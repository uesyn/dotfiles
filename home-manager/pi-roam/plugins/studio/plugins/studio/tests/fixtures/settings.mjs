export async function openLayout(b) {
  await b.click("[data-account]");
  await b.click('[data-me-section="studio"]');
  await b.wait(`document.querySelector('[data-studio-layout]')?.checkVisibility()`);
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
