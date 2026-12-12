// this tiny file exists only for the printable report page. that page has a security policy (csp) that blocks inline scripts,
// so the print button cannot use onclick in the html and has to be connected from an external file like this one.

// this looks for the button with the id printbtn and opens the browser print dialog when it is clicked.
// the question mark makes it do nothing (no error) when that button is not on the page.
// simple lang to, wala nang kailangan baguhin dito for now.
document
  .getElementById('printBtn')
  ?.addEventListener('click', () => window.print())
