const header = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in · Wisp</title>
<style>
body{margin:0;background:#f4f6fa;color:#182337;display:grid;place-items:center;min-height:100vh;font:15px system-ui}
form{width:min(320px,75vw);padding:36px;background:white;border:1px solid #dde3ec;border-radius:16px;box-shadow:0 12px 40px #1e325510}
h1{margin:0 0 28px;font-size:26px}label{display:block;margin:16px 0}
input,button{box-sizing:border-box;margin-top:7px;padding:12px;width:100%;font:inherit;border:1px solid #cad2df;border-radius:8px}
button{background:#274bc9;color:white;cursor:pointer;border:0}p{color:#ad2430}
a{color:#274bc9}code{display:block;overflow-wrap:anywhere;margin:16px 0;user-select:all}
</style>`;

export const loginHTML = header + `
<form method="post" action="/login"><h1>Sign in to Wisp</h1>
<label>Username<input name="name" autocomplete="username" required autofocus></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label>
<button>Sign in</button></form></html>`;

export const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const accountFields = `<label>Username<input name="name" required pattern="[a-zA-Z0-9_.\\-]{1,64}" autocomplete="username"></label>
    <label>Password (12 characters minimum)<input name="password" type="password" minlength="12" required autocomplete="new-password"></label>`;

export function accountPage(path: '/setup' | '/invite', message = '') {
  const title = path === '/setup' ? 'Create the first superuser' : 'Accept invitation';
  const token = path === '/setup' ? '<label>Setup token from the server terminal<input name="token" required autocomplete="off"></label>'
    : path === '/invite' ? '<input type="hidden" name="token" id="invite"><script>document.getElementById("invite").value=location.hash.slice(1)</script>' : '';
  return header.replace('Sign in', title) + `<main>
    <form method="post" action="${path}"><h1>${title}</h1>
    ${message ? `<p role="status">${escape(message)}</p>` : ''}
    ${token}
    ${accountFields}
    <button>Create account</button></form>
    </main></html>`;
}
