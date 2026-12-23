export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: cors });
    }

    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return Response.json({
        status: "online",
        name: "Kophnem AI"
      }, { headers: cors });
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      try {
        const { message } = await request.json();

        if (!message || typeof message !== "string") {
          return Response.json(
            { error: "Escribe un mensaje." },
            { status: 400, headers: cors }
          );
        }

        const result = await env.AI.run(
          "@cf/meta/llama-3.1-8b-instruct",
          {
            messages: [
              {
                role: "system",
                content: "Eres Kophnem AI, una inteligencia artificial amable, inteligente, paciente y honesta. Responde en español cuando el usuario escriba en español."
              },
              {
                role: "user",
                content: message
              }
            ]
          }
        );

        return Response.json({
          reply: result.response || "No pude generar una respuesta."
        }, { headers: cors });

      } catch (error) {
        return Response.json(
          { error: "No pude procesar tu mensaje." },
          { status: 500, headers: cors }
        );
      }
    }

    return Response.json({
      name: "Kophnem AI",
      status: "online"
    }, { headers: cors });
  }
};
