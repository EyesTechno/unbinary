export const $ = (id) => document.getElementById(id);

export function make(tag, properties = {}, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children.filter((child) => child !== undefined));
  return element;
}

// Says something in the status of the page, which screen readers read out loud.
export function say(text) {
  $("status").textContent = text;
}
