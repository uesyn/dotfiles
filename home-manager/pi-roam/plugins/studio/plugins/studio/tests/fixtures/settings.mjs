import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";

// Navigate through Pi's standard workspace and Thing settings, including first-time project setup.
export async function openMethods(b, db, project) {
  const place = project ?? db.pi;
  const kind = project ? "local.studio.project-defaults" : "local.studio.defaults";
  await b.click(project ? `[data-studio-project-settings="${project}"]` : "[data-studio-global-settings]");
  await b.wait(`!!document.querySelector('[data-things-workspace-settings="${place}"]')`);
  const row = (await db.placesIn(place, ctx)).find((r) => r.kind === kind);
  if (row) await b.click(`[data-things-row="${row.thing}"]`);
  else {
    await b.click("[data-things-new-here]");
    await b.click(`[data-things-make="${kind}"]`);
    await b.click("[data-things-make-go]:enabled");
  }
  const selector = project ? `[data-studio-method="${project}"]` : "[data-studio-default]";
  await b.wait(`!document.querySelector('[data-things-make-go]') && !!document.querySelector('${selector}')`);
}

export async function setMethod(b, selector, value) {
  const field = `document.querySelector('${selector}')`;
  await b.wait(`${field}?.matches(':enabled')`);
  await b.evaluate(`(() => {
    const s = ${field}; s.value = '${value}';
    if (s.value !== '${value}') throw Error('Missing choice: ' + '${value}');
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await b.wait(`${field}?.value === '${value}' && !${field}.disabled`);
}

// Exercise the same picker as a person, including the nested sheet on phones.
export async function chooseLayout(b, key, value) {
  const row = `[data-studio-picker="${key}"]`;
  const option = `[data-pick-option="${value}"]`;
  await b.click(row);
  await b.click(option);
  await b.wait(`!document.querySelector('${option}')`);
}

export async function closeLayout(b) {
  await b.escape();
  await b.wait(`!document.querySelector('[data-studio-layout]')`);
}
