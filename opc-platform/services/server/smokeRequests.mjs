export function isRouterModelRequest(body) {
  return Array.isArray(body?.tools) && body.tools.some((tool) =>
    tool?.type === 'function' && tool.function?.name === 'reply_to_user');
}

export function findRouterModelRequest(bodies, start, text) {
  return bodies.slice(start).find((body) => {
    if (!isRouterModelRequest(body)) return false;
    const last = body.messages?.at(-1);
    return last?.role === 'user' && JSON.stringify(last).includes(text);
  });
}
