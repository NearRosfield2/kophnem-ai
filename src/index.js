const MODEL = "@cf/meta/llama-3.1-8b-instruct";

export default {
  async fetch(request, env) {
    const headers = {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "https://nearrosfield2.github.io",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers });
    }

    if (new URL(request.url).pathname !== "/api/chat") {
      return Response.json({ error: "Ruta no encontrada" }, { status: 404, headers });
    }

    if (request.method !== "POST") {
      return Response.json({ error: "Método no permitido" }, { status: 405, headers });
    }

    try {
      const { message, sessionId } = await request.json();

      if (typeof message !== "string" || !message.trim() || message.length > 4000) {
        return Response.json({ error: "Mensaje no válido" }, { status: 400, headers });
      }

      if (typeof sessionId !== "string" || !/^[a-zA-Z0-9_-]{8,80}$/.test(sessionId)) {
        return Response.json({ error: "Sesión no válida" }, { status: 400, headers });
      }

      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
      `).run();

      const history = await env.DB.prepare(
        "SELECT role, content FROM messages WHERE session_id = ? ORDER BY id DESC LIMIT 12"
      ).bind(sessionId).all();

      const previous = (history.results || []).reverse();

      await env.DB.prepare(
        "INSERT INTO messages (session_id, role, content) VALUES (?, 'user', ?)"
      ).bind(sessionId, message.trim()).run();

      const answer = await env.AI.run(MODEL, {
        messages: [
          {
            role: "system",
            content: "Eres Kophnem AI, una asistente inteligente, amable, paciente y honesta. Hablas español de forma natural. Ayudas con programación, aprendizaje y creatividad. No inventes información."
          },
          ...previous,
          { role: "user", content: message.trim() }
        ]
      });

      const reply = answer.response || answer.result?.response;

      if (!reply) {
        throw new Error("El modelo no devolvió una respuesta.");
      }

      await env.DB.prepare(
        "INSERT INTO messages (session_id, role, content) VALUES (?, 'assistant', ?)"
      ).bind(sessionId, reply).run();

      return Response.json({ reply }, { headers });
    } catch (error) {
      return Response.json(
        { error: "No se pudo responder. Comprueba la configuración del servidor." },
        { status: 500, headers }
      );
    }
  }
};
