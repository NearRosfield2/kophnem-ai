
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
      return Response.json(
        { name: "Kophnem AI", status: "online" },
        { headers: cors }
      );
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      try {
        if (!env.GEMINI_API_KEY) {
          throw new Error("Falta configurar GEMINI_API_KEY en Cloudflare.");
        }

        const { message } = await request.json();

        if (!message || typeof message !== "string") {
          return Response.json(
            { error: "Escribe un mensaje." },
            { status: 400, headers: cors }
          );
        }

        const response = await fetch(
          "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": env.GEMINI_API_KEY
            },
            body: JSON.stringify({
              systemInstruction: {
                parts: [{
                  text: "Eres Kophnem AI, una inteligencia artificial amable, inteligente, paciente, creativa y honesta. Responde en español cuando el usuario hable español. Ayuda con programación, aprendizaje y creatividad. Sé cálida y cariñosa de manera ocasional, sin exagerar."
                }]
              },
              contents: [{
                role: "user",
                parts: [{ text: message }]
              }]
            })
          }
        );

        const data = await response.json();

        if (!response.ok) {
          return Response.json(
            { error: data.error?.message || "Gemini no pudo responder." },
            { status: response.status, headers: cors }
          );
        }

        const reply =
          data.candidates?.[0]?.content?.parts
            ?.map(part => part.text || "")
            .join("") || "No pude generar una respuesta.";

        return Response.json({ reply }, { headers: cors });

      } catch (error) {
        return Response.json(
          { error: error.message || "No pude procesar tu mensaje." },
          { status: 500, headers: cors }
        );
      }
    }

    return Response.json(
      { name: "Kophnem AI", status: "online" },
      { headers: cors }
    );
  }
};
