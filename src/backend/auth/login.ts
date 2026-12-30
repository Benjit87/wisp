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

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export function controls(current: string, list: { id: string; name: string; role: string }[], admin: boolean) {
  const options = list
    .map(
      (row) =>
        `<option value="${row.id}" ${row.id === current ? 'selected' : ''}>${escape(row.name)} · ${row.role}</option>`
    )
    .join('');
  const owner = list.some((row) => row.id === current && row.role === 'owner');
  return `<style>
  #workspace-menu[open]{width:min(340px,calc(100vw - 60px));box-shadow:0 12px 40px #18233722}
  #workspace-menu form{display:flex;gap:6px;margin-top:12px}
  #workspace-menu input,#workspace-menu select,#workspace-menu button{min-width:0;padding:7px;font:inherit;border:1px solid #cad2df;border-radius:6px}
  #workspace-menu input,#workspace-menu select[name=workspace]{flex:1}
  #workspace-menu button{cursor:pointer;background:#f4f6fa;color:#182337}
  </style><details id="workspace-menu" style="position:fixed;z-index:1000;top:12px;right:16px;padding:10px;background:white;color:#223;border:1px solid #ddd;border-radius:10px;font:14px system-ui">
  <summary style="cursor:pointer">Workspace · ${escape(list.find(row => row.id === current)?.name ?? '')}</summary>
  <form method="post" action="/__select"><select name="workspace" aria-label="Workspace">${options}</select><button>Open</button></form>
  <form method="post" action="/__create"><input required name="name" maxlength="80" placeholder="Workspace name"><button>Create</button></form>
  ${
    owner
      ? `<form method="post" action="/__member"><input type="hidden" name="workspace" value="${current}"><input required name="name" aria-label="Account username" placeholder="Username">
  <select name="role" aria-label="Workspace access"><option value="read">Read</option><option value="write">Write</option><option value="remove">Remove</option></select><button>Update access</button></form>`
      : ''
  }
  ${admin ? '<p><a href="/admin">Manage accounts</a></p>' : ''}
  <form method="post" action="/__logout"><button>Sign out</button></form></details>`;
}

export function accountPage(path: '/setup' | '/admin' | '/invite', message = '', link = '') {
  const title = path === '/setup' ? 'Create the first superuser' : path === '/admin' ? 'Manage accounts' : 'Accept invitation';
  const token = path === '/setup' ? '<label>Setup token from the server terminal<input name="token" required autocomplete="off"></label>'
    : path === '/invite' ? '<input type="hidden" name="token" id="invite"><script>document.getElementById("invite").value=location.hash.slice(1)</script>' : '';
  return header.replace('Sign in', title) + `<main>
    <form method="post" action="${path}"><h1>${title}</h1>
    ${message ? `<p role="status">${escape(message)}</p>` : ''}
    ${token}
    <label>Username<input name="name" required pattern="[a-zA-Z0-9_.\\-]{1,64}" autocomplete="username"></label>
    <label>Password (12 characters minimum)<input name="password" type="password" minlength="12" required autocomplete="new-password"></label>
    <button>Create account</button></form>
    ${path === '/admin' ? `<form method="post" action="/admin">
      ${link ? 'Share this link once within 24 hours<code>' + escape(link) + '</code>' : ''}
      <button name="action" value="invite">Generate invitation link</button><br><br><a href="/">Back to workspace</a></form>` : ''}
    </main></html>`;
}
