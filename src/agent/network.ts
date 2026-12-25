import ipaddr from 'ipaddr.js';

export function publicAddress(value: string) {
  const address = ipaddr.parse(value);
  return (
    address.range() === 'unicast' &&
    (address.kind() === 'ipv4' || (address as ipaddr.IPv6).match(ipaddr.IPv6.parse('2000::'), 3))
  );
}

export function endpoint(value: string) {
  const url = new URL(value);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (ipaddr.isValid(host)
      ? !publicAddress(host)
      : !host.includes('.') || /\.(localhost|internal|local)\.?$/i.test(host))
  ) {
    throw new Error('Expected a public HTTPS endpoint');
  }
  url.pathname = url.pathname.replace(/\/+$/, '') || '/v1';
  return url.href.replace(/\/$/, '');
}
