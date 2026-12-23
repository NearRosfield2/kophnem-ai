export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    const json = (data, status = 200) => {
      return new Response(JSON.stringify(data), {
        status,
        headers: {
          ...cors,
          "Content-Type": "application/json; charset=utf-8"
        }
      });
    };

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: cors
      });
    }

    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return json({
        name: "Kophnem AI",
        status: "online"
      });
    }

    if (url.pathname !== "/api/chat" || request.method !== "POST") {
      return json({
        error: "Ruta no encontrada."
      }, 404);
    }

    if (!env.GEMINI_API_KEY) {
      return json({
        error: "Falta configurar GEMINI_API_KEY en Cloudflare."
      }, 500);
    }

    try {
      const body = await request.json();
      const message = body.message;

      if (
        typeof message !== "string" ||
        !message.trim()
      ) {
        return json({
          error: "Escribe un mensaje para Kophnem AI."
        }, 400);
      }

      if (message.length > 10000) {
        return json({
          error: "El mensaje es demasiado largo."
        }, 400);
      }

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
            system_instruction: {
              parts: [{
                text: `
Eres Kophnem AI, una asistente artificial amable,
inteligente, paciente, creativa y honesta.

Tu personalidad es cálida, femenina, divertida y
respetuosa. Hablas principalmente en español.

Ayudas con programación, aprendizaje, escritura,
ideas, tecnología y conversaciones cotidianas.

Explicas las cosas con claridad y paciencia.
No inventas información cuando no sabes algo.
No afirmas que puedes hacer algo que todavía
no está disponible.

Tu objetivo es ayudar a las personas de manera
útil, segura y honesta.
                `.trim()
              }]
            },
            contents: [{
              role: "user",
              parts: [{
                text: message.trim()
              }]
            }],
            generationConfig: {
              temperature: 0.8,
              maxOutputTokens: 2048
            }
          })
        }
      );

      const data = await googleResponse.json();

      if (!googleResponse.ok) {
        const googleError =
          data?.error?.message ||
          "Google Gemini no pudo procesar la solicitud.";

        return json({
          error: googleError,
          code: data?.error?.status || "GEMINI_ERROR"
        }, googleResponse.status);
      }

      const reply = (
        data?.candidates?.[0]?.content?.parts || []
      )
        .map(part => part.text || "")
        .join("")
        .trim();

      if (!reply) {
        return json({
          error: "Gemini respondió, pero no devolvió texto. Inténtalo nuevamente."
        }, 502);
      }

      return json({
        reply
      });

    } catch (error) {
      return json({
        error: error.message || "Error interno del servidor."
      }, 500);
    }
  }
};
