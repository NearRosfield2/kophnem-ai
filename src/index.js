
export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {
          ...cors,
          "Content-Type": "application/json; charset=utf-8"
        }
      });

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/health") {
      return json({ name: "Kophnem AI", status: "online" });
    }

    if (!env.DB) {
      return json({ error: "La base de datos D1 no está conectada." }, 500);
    }

    const validOwner = value =>
      typeof value === "string" &&
      /^[a-zA-Z0-9_-]{8,100}$/.test(value);

    try {
      // =====================================
      // GENERAR IMÁGENES
      // =====================================
      if (path === "/api/generate-image" && request.method === "POST") {
        if (!env.AI) {
          return json({ error: "Workers AI no está conectado." }, 500);
        }

        const body = await request.json();
        const prompt = typeof body.prompt === "string"
          ? body.prompt.trim()
          : "";

        if (!prompt) {
          return json({ error: "Describe la imagen que quieres crear." }, 400);
        }

        if (prompt.length > 2048) {
          return json({ error: "La descripción supera los 2048 caracteres." }, 400);
        }

        const result = await env.AI.run(
          "@cf/black-forest-labs/flux-1-schnell",
          {
            prompt,
            steps: 4
          }
        );

        if (!result || !result.image) {
          return json({ error: "No se pudo generar la imagen." }, 502);
        }

        return json({
          success: true,
          image: "data:image/jpeg;base64," + result.image
        });
      }

      // =====================================
      // CREAR CONVERSACIÓN
      // =====================================
      if (path === "/api/conversations" && request.method === "POST") {
        const body = await request.json();
        const ownerId = body.ownerId;

        if (!validOwner(ownerId)) {
          return json({ error: "Identificador no válido." }, 400);
        }

        const id = crypto.randomUUID();

        const title =
          typeof body.title === "string" && body.title.trim()
            ? body.title.trim().slice(0, 100)
            : "Nueva conversación";

        await env.DB.prepare(`
          INSERT INTO conversations (id, owner_id, title)
          VALUES (?, ?, ?)
        `).bind(id, ownerId, title).run();

        return json({
          conversation: { id, title }
        }, 201);
      }

      // =====================================
      // LISTAR CONVERSACIONES
      // =====================================
      if (path === "/api/conversations" && request.method === "GET") {
        const ownerId = url.searchParams.get("ownerId");

        if (!validOwner(ownerId)) {
          return json({ error: "Identificador no válido." }, 400);
        }

        const result = await env.DB.prepare(`
          SELECT id, title, created_at, updated_at
          FROM conversations
          WHERE owner_id = ?
          ORDER BY updated_at DESC
        `).bind(ownerId).all();

        return json({
          conversations: result.results || []
        });
      }

      // =====================================
      // OPERACIONES DE UNA CONVERSACIÓN
      // =====================================
      const match = path.match(
        /^\/api\/conversations\/([^/]+)(\/messages)?$/
      );

      if (match) {
        const conversationId = match[1];
        const isMessages = Boolean(match[2]);

        let body = {};

        if (request.method === "POST" || request.method === "PATCH") {
          body = await request.json();
        }

        const ownerId =
          body.ownerId || url.searchParams.get("ownerId");

        if (!validOwner(ownerId)) {
          return json({ error: "Identificador no válido." }, 400);
        }

        const conversation = await env.DB.prepare(`
          SELECT id, title
          FROM conversations
          WHERE id = ? AND owner_id = ?
        `).bind(conversationId, ownerId).first();

        if (!conversation) {
          return json({ error: "Conversación no encontrada." }, 404);
        }

        // LEER MENSAJES
        if (isMessages && request.method === "GET") {
          const result = await env.DB.prepare(`
            SELECT id, role, content, created_at
            FROM conversation_messages
            WHERE conversation_id = ?
            ORDER BY id ASC
          `).bind(conversationId).all();

          return json({
            messages: result.results || []
          });
        }

        // ENVIAR MENSAJE Y RECIBIR RESPUESTA
        if (isMessages && request.method === "POST") {
          if (!env.GEMINI_API_KEY) {
            return json({ error: "Falta configurar GEMINI_API_KEY." }, 500);
          }

          const message = typeof body.message === "string"
            ? body.message.trim()
            : "";

          if (!message && !Array.isArray(body.attachments)) {
            return json({ error: "Escribe un mensaje o adjunta un archivo." }, 400);
          }

          if (message.length > 10000) {
            return json({ error: "El mensaje es demasiado largo." }, 400);
          }

          // Recuperar historial
          const previous = await env.DB.prepare(`
            SELECT role, content
            FROM conversation_messages
            WHERE conversation_id = ?
            ORDER BY id DESC
            LIMIT 20
          `).bind(conversationId).all();

          const history = (previous.results || []).reverse();

          const contents = history
            .filter(item =>
              (item.role === "user" || item.role === "model") &&
              typeof item.content === "string"
            )
            .map(item => ({
              role: item.role,
              parts: [{ text: item.content }]
            }));

          // Preparar mensaje actual y archivos
          const parts = [];

          if (message) {
            parts.push({ text: message });
          }

          const attachments = Array.isArray(body.attachments)
            ? body.attachments
            : [];

          if (attachments.length > 3) {
            return json({ error: "Puedes adjuntar hasta 3 archivos por mensaje." }, 400);
          }

          let attachmentDescription = "";

          for (const file of attachments) {
            if (
              !file ||
              typeof file.name !== "string" ||
              typeof file.mimeType !== "string" ||
              typeof file.data !== "string"
            ) {
              return json({ error: "Formato de archivo no válido." }, 400);
            }

            const mime = file.mimeType.toLowerCase();
            const allowed = [
              "image/jpeg",
              "image/png",
              "image/webp",
              "application/pdf",
              "text/plain"
            ];

            if (!allowed.includes(mime)) {
              return json({
                error: "Tipo no permitido. Usa JPG, PNG, WEBP, PDF o TXT."
              }, 400);
            }

            if (file.data.length > 5 * 1024 * 1024) {
              return json({ error: "El archivo es demasiado grande. Máximo 5 MB." }, 400);
            }

            attachmentDescription += `[Archivo adjunto: ${file.name}]\n`;

            if (mime === "text/plain") {
              try {
                const decoded = atob(file.data);
                const bytes = Uint8Array.from(decoded, c => c.charCodeAt(0));
                const text = new TextDecoder().decode(bytes);

                parts.push({
                  text: `Contenido del archivo ${file.name}:\n${text.slice(0, 20000)}`
                });
              } catch {
                return json({ error: "No se pudo leer el archivo TXT." }, 400);
              }
            } else {
              parts.push({
                inline_data: {
                  mime_type: mime,
                  data: file.data
                }
              });
            }
          }

          // El mensaje se incorpora al historial de Gemini
          if (!parts.length) {
            parts.push({ text: "Hola." });
          }

          contents.push({
            role: "user",
            parts
          });

          const model = "gemini-3.5-flash-lite";

          const googleResponse = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": env.GEMINI_API_KEY
              },
              body: JSON.stringify({
                systemInstruction: {
                  parts: [{
                    text: `
Eres Kophnem AI, una asistente artificial amable,
inteligente, paciente, creativa y honesta.

Tu personalidad es cálida, femenina, divertida y respetuosa.
Habla principalmente en español.

Ayudas con programación, aprendizaje, escritura,
ideas, tecnología y conversaciones cotidianas.

Puedes analizar imágenes y documentos adjuntos.
Describe lo que realmente aparece en ellos.
No inventes información cuando no sepas algo.
No afirmes que puedes hacer algo que no está disponible.

Tu objetivo es ayudar de manera útil, segura y honesta.
                    `.trim()
                  }]
                },
                contents,
                generationConfig: {
                  temperature: 0.8,
                  maxOutputTokens: 2048
                }
              })
            }
          );

          const data = await googleResponse.json();

          if (!googleResponse.ok) {
            return json({
              error: data.error?.message || "Gemini no pudo responder."
            }, googleResponse.status);
          }

          const reply = (data.candidates?.[0]?.content?.parts || [])
            .map(part => part.text || "")
            .join("")
            .trim();

          if (!reply) {
            return json({
              error: "Gemini no devolvió una respuesta."
            }, 502);
          }

          // Guardar mensajes sin almacenar los archivos originales
          const savedUserMessage =
            (message || "Analiza los archivos adjuntos.") +
            (attachmentDescription ? "\n" + attachmentDescription : "");

          await env.DB.batch([
            env.DB.prepare(`
              INSERT INTO conversation_messages
              (conversation_id, role, content)
              VALUES (?, 'user', ?)
            `).bind(conversationId, savedUserMessage),

            env.DB.prepare(`
              INSERT INTO conversation_messages
              (conversation_id, role, content)
              VALUES (?, 'model', ?)
            `).bind(conversationId, reply),

            env.DB.prepare(`
              UPDATE conversations
              SET updated_at = CURRENT_TIMESTAMP
              WHERE id = ?
            `).bind(conversationId)
          ]);

          if (conversation.title === "Nueva conversación" && message) {
            await env.DB.prepare(`
              UPDATE conversations
              SET title = ?
              WHERE id = ? AND owner_id = ?
            `).bind(message.slice(0, 60), conversationId, ownerId).run();
          }

          return json({ reply });
        }

        // CAMBIAR TÍTULO
        if (!isMessages && request.method === "PATCH") {
          const title = body.title;

          if (typeof title !== "string" || !title.trim()) {
            return json({ error: "Escribe un título válido." }, 400);
          }

          await env.DB.prepare(`
            UPDATE conversations
            SET title = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND owner_id = ?
          `).bind(title.trim().slice(0, 100), conversationId, ownerId).run();

          return json({ success: true });
        }

        // ELIMINAR CONVERSACIÓN
        if (!isMessages && request.method === "DELETE") {
          await env.DB.batch([
            env.DB.prepare(`
              DELETE FROM conversation_messages
              WHERE conversation_id = ?
            `).bind(conversationId),

            env.DB.prepare(`
              DELETE FROM conversations
              WHERE id = ? AND owner_id = ?
            `).bind(conversationId, ownerId)
          ]);

          return json({ success: true });
        }
      }

      return json({ error: "Ruta no encontrada." }, 404);

    } catch (error) {
      return json({
        error: error.message || "Error interno del servidor."
      }, 500);
    }
  }
};
