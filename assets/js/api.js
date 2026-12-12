//this file is the one place the app shell uses to talk to the server (api.php), every screen goes through it.
//this means every call returns the parsed json on success, or throws an apierror with a message that is safe to show to the person.
//this is the js side only, ako na bahala sa php (api.php) at sa response format, ayos muna dito yung js part.
//this is why login.js has its own small send() instead of using this file, kasi ang login page walang shell at wala pang session.

//this is the csrf token that protects every post request. it starts from the csrf meta tag that php prints in the page.
//this token is then replaced every time the server sends a newer one, and it is an empty string when the meta tag is missing.
let csrf = document.querySelector('meta[name="csrf"]')?.content || ''
//this is the url of the php endpoint. the api meta tag can change it, otherwise it uses api.php in the same folder as the page.
const base = document.querySelector('meta[name="api"]')?.content || 'api.php'

//this is the error type that every failed call throws, so a screen can use one catch and show e.message directly.
//this status is the http status (0 means the request never reached the server).
//this code is a short word from php, like wrong_password or blocked, that screens can check. it is network when the server cannot be reached.
export class ApiError extends Error {
  constructor (message, status = 0, code = 'error') {
    super(message)
    this.status = status
    this.code = code
  }
}

//this lets app.js hand over the token it got from auth.me, so the very first post already has a valid token.
export const setCsrf = t => {
  csrf = t
}

/**
 * this is the shared online or offline flag. every call updates it, and the shell listens to the connection event
 * to show or hide the can't reach the server banner. the event detail is true when online and false when offline.
 */
export const connection = {
  online: true,
  //this only reacts when the value really changed, so the banner is not redrawn on every successful request.
  set (v) {
    if (v === this.online) return
    //this saves the new state and tells the shell with a window event named connection.
    this.online = v
    window.dispatchEvent(new CustomEvent('connection', { detail: v }))
  }
}

//this is the one function every request goes through. action is the name php routes on (like auth.me or auth.login)
//this action name is sent in the url as ?a=action. method is get by default, and params become extra query string values.
//this body is the object that is sent as json when the method is post.
async function call (action, { method = 'GET', params = {}, body = {} } = {}) {
  //this builds the full url from base (relative to the current page) and adds the action name.
  const url = new URL(base, location.href)
  url.searchParams.set('a', action)
  //this adds every param to the query string but skips undefined, null and empty values.
  //this way filters that are not set never show up in the url.
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v)
  //this holds the raw response. it is declared outside the try so the code after it can use it.
  let res
  //this sends the request. same-origin sends the session cookie so php knows who is signed in.
  //this post carries the json body and the csrf token in a header, while a get only asks for json.
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers:
        method === 'POST'
          ? { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }
          : { Accept: 'application/json' },
      body: method === 'POST' ? JSON.stringify(body) : undefined
    })
  } catch {
    //this only runs when fetch itself fails (server off, no network), not for http errors like 404 or 500.
    //this marks the connection as offline so the banner shows, then throws an apierror with status 0 and the code network.
    //this message mentions xampp because this version runs locally.
    connection.set(false)
    throw new ApiError(
      'The server could not be reached. Check that Apache and MySQL are running in XAMPP.',
      0,
      'network'
    )
  }
  //this means the server answered with something (even an error), so the connection is back and the offline banner clears.
  connection.set(true)
  //this tries to read the body as json. php should always answer json, but if it does not (like a php crash page).
  //this means data stays null and the generic message below is used instead.
  let data = null
  try {
    data = await res.json()
  } catch {
    //this means the body was not json, so ignore it and keep data as null.
  }
  //this handles every http error (any status outside 200 to 299).
  if (!res.ok) {
    //this 401 means the session is gone or expired, so send the person to login.php.
    //this is skipped when already on the login page, to avoid a redirect loop.
    if (res.status === 401 && !location.pathname.endsWith('login.php')) {
      location.href = 'login.php'
    }
    //this 403 with the code blocked means the account or shop was blocked (for example the subscription ended).
    //this reload makes boot() in app.js ask auth.me again and show the blocked screen.
    if (res.status === 403 && data?.code === 'blocked') {
      location.reload()
    }
    //this throws the readable message from php when it sent one, or a generic message when it did not.
    //this keeps status and code, so screens can react to specific errors.
    throw new ApiError(
      data?.error || 'Something went wrong. Try again.',
      res.status,
      data?.code || 'error'
    )
  }
  //this saves a fresh csrf token when the server rotated it, so the next post uses the newest one.
  if (data?.csrf) csrf = data.csrf
  return data
}

//this pair is what screens actually use: get('action', {filters}) for reads and post('action', {body}) for writes.
export const get = (action, params) => call(action, { params })
export const post = (action, body) => call(action, { method: 'POST', body })
