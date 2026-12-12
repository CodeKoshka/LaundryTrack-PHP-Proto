//this tiny file exists only for the printable report page, which has a security policy (csp) that blocks inline scripts.
//this means the print button cannot use onclick in the html, so it has to be connected from an external file like this one.

//this looks for the button with the id printbtn and opens the browser print dialog when it is clicked.
//this question mark makes it do nothing (no error) when that button is not on the page.
//this is simple lang, wala nang kailangan baguhin dito for now.
document
  .getElementById('printBtn')
  ?.addEventListener('click', () => window.print())
