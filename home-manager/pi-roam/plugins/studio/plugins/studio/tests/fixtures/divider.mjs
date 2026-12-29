// The centre of each vertical divider now toggles the region. Resize above it.
export async function dragDivider(b, selector, x, y) {
  const box = await b.box(selector);
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 4 };
  const send = (type, params) => b.call("Input.dispatchMouseEvent", { type, ...params });
  await send("mouseMoved", start);
  await send("mousePressed", { ...start, button: "left", buttons: 1, clickCount: 1 });
  await send("mouseMoved", { x, y, button: "left", buttons: 1 });
  await send("mouseReleased", { x, y, button: "left", clickCount: 1 });
}
