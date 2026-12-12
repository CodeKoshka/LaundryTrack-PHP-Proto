//this file is the shared memory of the app: who is signed in, which shop they belong to, the shop's price list and the brand color.
//this file is filled once by app.js at start-up and refreshed every 30 seconds, and the screens read from it.
//this is ayos na tong state, simple lang kaya walang framework, plain object lang.

//this is the one shared object, named s. the values below are only starting values, the real ones come from the auth.me answer.
export const S = {
  //this is the signed in account (id, name, initials, role, rolelabel, email and defaultpassword). it stays null until auth.me answers.
  user: null,
  //this is the shop record (name, status like trial, and daysleft for the subscription banner). it stays null until auth.me answers.
  shop: null,
  //this is the shop's own price list from settings. every service and every detergent has a code and a price (see pricefor below).
  catalog: { services: [], detergents: [] },
  //this says if the owner already set the prices. it starts as true and the server sets the real value.
  pricesConfigured: true,
  //this is the shop color. primary is the hex color used as the accent (the default is the teal of the brand).
  //this publishedat is when the color was last published, and cooldownseconds is the wait before it can be changed again.
  brand: { primary: '#0E7C86', publishedAt: null, cooldownSeconds: 0 },
  //this is extra server config from auth.me (for example shoplocation, which the sidebar shows under the shop name).
  config: {}
}

//this paints the shop color on the whole app by setting the --accent css variable on the html element.
//this way every button and highlight that uses var(--accent) changes right away.
export function applyBrand (primary) {
  document.documentElement.style.setProperty('--accent', primary)
  //this also updates the theme-color meta tag so the phone browser bar has the same color. it is skipped when the tag is missing.
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', primary)
}

//this pair looks up one service (like wash, dry or both) or one detergent (like own or shop) in the catalog by its code.
//this gives undefined when the code is not in the catalog.
export const findService = code => S.catalog.services.find(s => s.code === code)
export const findDetergent = code =>
  S.catalog.detergents.find(d => d.code === code)

/**
 * this gives the price of a service with a detergent: the service price plus the detergent price.
 * a code that is missing counts as 0, so own detergent and none are free (nothing is added).
 */
export const priceFor = (service, detergent) =>
  (findService(service)?.price ?? 0) + (findDetergent(detergent)?.price ?? 0)

/**
 * this moves to another screen. screens live at #/orders, #/customers, and so on.
 * replace true swaps the current history entry instead of adding a new one.
 */
export const go = (path, replace = false) => {
  //this changes the url hash and app.js (it listens to hashchange) loads the matching screen.
  //this replace is used for redirects, so the back button does not return to a page that was only a redirect.
  if (replace) location.replace('#' + path)
  else location.hash = '#' + path
}
