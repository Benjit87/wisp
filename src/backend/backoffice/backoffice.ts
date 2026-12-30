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
nav,.heading,nav a{display:flex;align-items:center;gap:14px}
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
section{max-width:460px;margin-top:28px}
section,.card{background:white;border-radius:16px;border:1px solid #dce6e0;padding:24px;box-shadow:0 3px 9px #14382806}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr));gap:18px;margin-top:28px}
.card{display:grid;grid-template-columns:1fr auto;align-items:center;row-gap:18px}
.card div{grid-column:1/-1}
.card:focus-visible{outline:3px solid #176747;outline-offset:4px}
.card:hover{border-color:#549a79}
.card svg{background:#e3f5ec;color:#176747;border-radius:12px;padding:11px}
.card span{color:#176747;font-size:22px}
label,input{display:block;width:100%;margin:12px 0}
input{margin-top:5px}section button,.primary.back{margin-top:16px}
</style></head><body>
<header><nav><a href="${routes.backoffice}"><img src="/favicon.svg" width="32" height="32" alt="Wisp">Backoffice</a>
<form method="post" action="/__logout"><button>Sign out</button></form></nav></header>
<main><div class="heading"><h1>${title}</h1>${action}</div>${content}</main></body></html>`;
}

function card(href: string, title: string, description: string, icon: string) {
  return `<a class="card" href="${href}">
    <svg aria-hidden="true" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="${icon}"/></svg>
    <span aria-hidden="true">→</span><div><h2>${title}</h2><p>${description}</p></div></a>`;
}

export function backofficePage(superuser: boolean) {
  const cards = [
    card(routes.editor, 'Editor', 'Edit page source files', 'M8 6 2 12l6 6M16 6l6 6-6 6M14 3l-4 18'),
    card(routes.chat, 'Chat', 'Talk to the coding agent', 'M6 3h12q3 0 3 3v9q0 3-3 3h-8l-6 4v-4q-2-1-2-3V6q0-3 4-3ZM7 9h9M7 13h5'),
  ];
  if (superuser && routes.admin)
    cards.push(card(routes.admin, 'Admin', 'Create user accounts', 'M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 12l3 3 5-6'));
  return backoffice('Backoffice', `<div class="cards">${cards.join('')}</div>`, '<a class="primary" href="/">Open Home</a>');
}

export function deniedPage() {
  return backoffice('Access Denied', `<p>Only superusers can manage accounts.</p>
    <a class="primary back" href="${routes.backoffice}">Back to Backoffice</a>`);
}

export function adminPage(message = '') {
  return backoffice('Admin', `<section><h2>Create account</h2>
    ${message ? `<p role="status">${escape(message)}</p>` : ''}
    <form method="post" action="${routes.admin}">${accountFields}<button>Create account</button></form></section>`);
}
