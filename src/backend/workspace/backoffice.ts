import { routes } from '../site';
import { accountFields, escape } from '../auth/login';

function backoffice(title: string, content: string, action = '') {
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Wisp</title>
<style>
*{box-sizing:border-box}
body{margin:0;color:#172f29;background:#f6f9f7;font:16px/1.5 system-ui,sans-serif}
header{background:white;border-bottom:1px solid #dce6e0}
nav,main{width:min(960px,90%);margin:auto}
nav,.heading,nav a,.card{display:flex;align-items:center;gap:14px}
nav,.heading{justify-content:space-between;flex-wrap:wrap}
nav{padding:14px 0}nav a{font-weight:650;gap:10px}
main{padding:clamp(32px,7vw,72px) 0}
h1,h2,p{margin:0}h1{font-size:clamp(30px,5vw,42px);letter-spacing:-.04em}
h2{font-size:20px;letter-spacing:-.02em}
p{color:#52665e;margin-top:6px}
a{color:inherit;text-decoration:none}
button,.primary,input{font:inherit;padding:10px 16px;border:1px solid #bccfc6;border-radius:9px}
button,.primary{display:inline-block;color:white;background:#176747;border-color:transparent;font-weight:600;cursor:pointer}
button:hover,.primary:hover{background:#104c34}
nav button{background:white;color:#284439;border-color:#dce6e0;padding:7px 14px}
nav button:hover{background:#edf5f1}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:24px;margin-top:28px;align-items:start}
section,.card{background:white;border-radius:16px;border:1px solid #dce6e0;padding:24px;box-shadow:0 3px 9px #14382806}
.card{margin-top:28px;max-width:460px;flex-wrap:wrap}
.card:hover{border-color:#549a79}
.card svg{background:#e3f5ec;color:#176747;border-radius:12px;padding:11px}
.card span{margin-left:auto;font-size:22px}
label,input{display:block;width:100%;margin:12px 0}
input{margin-top:5px}section button,.primary.back{margin-top:16px}
code{display:block;overflow-wrap:anywhere;user-select:all;padding:12px;background:#edf5f1;margin-top:14px}
</style></head><body>
<header><nav><a href="${routes.workspace}"><img src="/favicon.svg" width="32" height="32" alt="Wisp">Workspace</a>
<form method="post" action="/__logout"><button>Sign out</button></form></nav></header>
<main><div class="heading"><h1>${title}</h1>${action}</div>${content}</main></body></html>`;
}

export function workspacePage(superuser: boolean) {
  const card = `<a class="card" href="${routes.admin}">
    <svg aria-hidden="true" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
    <path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6Z"/><path d="m8 12 3 3 5-6"/></svg>
    <div><h2>Admin</h2><p>Manage accounts and invitations</p></div><span aria-hidden="true">→</span></a>`;
  return backoffice('Workspace', superuser ? card : '', '<a class="primary" href="/">Open Home</a>');
}

export function deniedPage() {
  return backoffice('Access Denied', `<p>Only superusers can manage accounts.</p>
    <a class="primary back" href="${routes.workspace}">Back to Workspace</a>`);
}

export function adminPage(message = '', link = '') {
  return backoffice('Admin', `<div class="grid">
    <section><h2>Create account</h2>
    ${message ? `<p role="status">${escape(message)}</p>` : ''}
    <form method="post" action="${routes.admin}">${accountFields}<button>Create account</button></form></section>
    <section><h2>Invite someone</h2><p>Share a single-use link that expires in 24 hours.</p>
    ${link ? '<code>' + escape(link) + '</code>' : ''}
    <form method="post" action="${routes.admin}"><button name="action" value="invite">Generate invitation link</button></form>
    </section></div>`);
}
