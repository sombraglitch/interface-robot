export async function attachOpenCodeImages(
  request: Request,
  images: readonly { dataBase64: string; mimeType?: string; caption?: string }[],
): Promise<Request> {
  if (!new URL(request.url).pathname.endsWith("/responses")) {
    throw new Error("OpenCode image input currently requires an OpenAI Responses model.");
  }
  const body = await request.clone().json() as {
    input?: { role?: string; content?: unknown }[];
  };
  const message = body.input?.filter((item) => item.role === "user").at(-1);
  if (!message || !Array.isArray(message.content)) {
    throw new Error("OpenCode did not produce a compatible image request.");
  }
  message.content.push(...images.flatMap((image) => [
    ...(image.caption ? [{ type: "input_text", text: image.caption }] : []),
    {
      type: "input_image",
      image_url: `data:${image.mimeType ?? "image/jpeg"};base64,${image.dataBase64}`,
    },
  ]));
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  return new Request(request, { headers, body: JSON.stringify(body) });
}
