
export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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

    if (url.pathname === "/api/health") {
      return json({ nombre: "Kophnem AI", estado: "en línea" });
    }

    if (!env.DB) {
      return json({ error: "La base de datos DB no está conectada." }, 500);
    }

    try {
      // LISTAR CONVERSACIONES
      if (url.pathname === "/api/conversations" && request.method === "GET") {
        const ownerId = url.searchParams.get("ownerId");

        if (!ownerId) {
          return json({ error: "Falta ownerId." }, 400);
        }

        const result = await env.DB.prepare(`
          SELECT id, title, created_at, updated_at
          FROM conversations
          WHERE owner_id = ?
          ORDER BY updated_at DESC
        `).bind(ownerId).all();

        return json({ conversations: result.results || [] });
      }

      // LEER UNA CONVERSACIÓN Y SUS MENSAJES
      if (url.pathname.startsWith("/api/conversations/") &&
          request.method === "GET") {
        const id = url.pathname.split("/").pop();
        const ownerId = url.searchParams.get("ownerId");

        if (!ownerId || !id) {
          return json({ error: "Faltan datos de la conversación." }, 400);
        }

        const conversation = await env.DB.prepare(`
          SELECT id, title, created_at, updated_at
          FROM conversations
          WHERE id = ? AND owner_id = ?
        `).bind(id, ownerId).first();

        if (!conversation) {
          return json({ error: "Conversación no encontrada." }, 404);
        }

        const result = await env.DB.prepare(`
          SELECT role, content, created_at
          FROM conversation_messages
          WHERE conversation_id = ?
          ORDER BY id ASC
        `).bind(id).all();

        return json({
          conversation,
          messages: result.results || []
        });
      }

      // ELIMINAR UNA CONVERSACIÓN
      if (url.pathname.startsWith("/api/conversations/") &&
          request.method === "DELETE") {
        const id = url.pathname.split("/").pop();
        const body = await request.json();
        const ownerId = body.ownerId;

        if (!ownerId || !id) {
          return json({ error: "Faltan datos." }, 400);
        }

        const result = await env.DB.prepare(`
          DELETE FROM conversations
          WHERE id = ? AND owner_id = ?
        `).bind(id, ownerId).run();

        return json({ deleted: result.meta.changes > 0 });
      }

      // CHAT
      if (url.pathname !== "/api/chat" || request.method !== "POST") {
        return json({ error: "Ruta no encontrada." }, 404);
      }

      if (!env.GEMINI_API_KEY) {
        return json({
          error: "Falta configurar GEMINI_API_KEY en Cloudflare."
        }, 500);
      }

      const body = await request.json();
      const message = body.message;
      const ownerId = body.ownerId;
      let conversationId = body.conversationId;

      if (typeof message !== "string" || !message.trim()) {
        return json({ error: "Escribe un mensaje para Kophnem AI." }, 400);
      }

      if (message.length > 10000) {
        return json({ error: "El mensaje es demasiado largo." }, 400);
      }

      if (typeof ownerId !== "string" || !ownerId.trim()) {
        return json({ error: "Falta el identificador del navegador." }, 400);
      }

      // CREAR O COMPROBAR CONVERSACIÓN
      if (!conversationId) {
        conversationId = crypto.randomUUID();

        await env.DB.prepare(`
          INSERT INTO conversations (id, owner_id, title)
          VALUES (?, ?, ?)
        `).bind(
          conversationId,
          ownerId,
          message.trim().slice(0, 60)
        ).run();

      } else {
        const existing = await env.DB.prepare(`
          SELECT id FROM conversations
          WHERE id = ? AND owner_id = ?
        `).bind(conversationId, ownerId).first();

        if (!existing) {
          return json({ error: "Conversación no encontrada." }, 404);
        }
      }

      // RECUPERAR HISTORIAL DESDE D1
      const saved = await env.DB.prepare(`
        SELECT role, content
        FROM conversation_messages
        WHERE conversation_id = ?
        ORDER BY id DESC
        LIMIT 20
      `).bind(conversationId).all();

      const history = (saved.results || []).reverse();

      const contents = history.map(item => ({
        role: item.role,
        parts: [{ text: item.content }]
      }));

      contents.push({
        role: "user",
        parts: [{ text: message.trim() }]
      });

      // GEMINI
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

Explicas las cosas con claridad y paciencia.
No inventes información cuando no sabes algo.
No afirmes que puedes hacer algo que todavía
no está disponible.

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
          error: data.error?.message ||
            "Gemini no pudo procesar la solicitud.",
          code: data.error?.status || "GEMINI_ERROR"
        }, googleResponse.status);
      }

      const respuesta = (
        data.candidates?.[0]?.content?.parts || []
      )
        .map(part => part.text || "")
        .join("")
        .trim();

      if (!respuesta) {
        return json({
          error: "Gemini respondió, pero no devolvió texto."
        }, 502);
      }

      // GUARDAR MENSAJE Y RESPUESTA EN D1
      await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO conversation_messages
          (conversation_id, role, content)
          VALUES (?, 'user', ?)
        `).bind(conversationId, message.trim()),

        env.DB.prepare(`
          INSERT INTO conversation_messages
          (conversation_id, role, content)
          VALUES (?, 'model', ?)
        `).bind(conversationId, respuesta),

        env.DB.prepare(`
          UPDATE conversations
          SET updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).bind(conversationId)
      ]);

      return json({
        reply: respuesta,
        conversationId
      });

    } catch (error) {
      return json({
        error: error.message || "Error interno del servidor."
      }, 500);
    }
  }
};
