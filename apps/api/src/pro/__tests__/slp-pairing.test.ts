import { describe, expect, it } from 'bun:test';
import { buildHostProfile, computeTrustFingerprint, parsePairingLink } from '../slp/pairing';

function makeOfferLink(
  payload: Record<string, unknown>,
  base = 'https://paseo.example.com',
): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${base}/#offer=${encoded}`;
}

describe('SLP pairing parser', () => {
  it('parses a v2 #offer link, normalizes endpoint, and builds strict HostProfile', () => {
    const link = makeOfferLink({
      v: 2,
      serverId: 'srv-123',
      daemonPublicKeyB64: 'AAAAbbbbCCCCdddd',
      relay: { endpoint: 'Relay.Paseo.SH:443' },
      minimumSecurityMode: 'protected',
    });

    const parsed = parsePairingLink(link);
    expect(parsed).toEqual({
      serverId: 'srv-123',
      daemonPublicKeyB64: 'AAAAbbbbCCCCdddd',
      relayEndpoint: 'relay.paseo.sh:443',
      useTls: true,
      minimumSecurityMode: 'protected',
      trustFingerprint: computeTrustFingerprint({
        serverId: 'srv-123',
        daemonPublicKeyB64: 'AAAAbbbbCCCCdddd',
        relayEndpoint: 'relay.paseo.sh:443',
        useTls: true,
        minimumSecurityMode: 'protected',
      }),
    });

    const now = new Date('2026-12-06T08:00:00.000Z');
    const profile = buildHostProfile(parsed, 'Workstation', now);
    expect(profile).toEqual({
      serverId: 'srv-123',
      label: 'Workstation',
      appearance: { color: 'none', badgeDisplay: null },
      lifecycle: {},
      connections: [
        {
          id: 'relay:wss:relay.paseo.sh:443',
          type: 'relay',
          relayEndpoint: 'relay.paseo.sh:443',
          useTls: true,
          daemonPublicKeyB64: 'AAAAbbbbCCCCdddd',
          minimumSecurityMode: 'protected',
        },
      ],
      preferredConnectionId: 'relay:wss:relay.paseo.sh:443',
      createdAt: '2026-12-06T08:00:00.000Z',
      updatedAt: '2026-12-06T08:00:00.000Z',
    });
    expect('password' in profile).toBe(false);
    expect('clientId' in profile).toBe(false);
  });

  it('parses #connect= and relay:// URIs and infers non-443 TLS false', () => {
    const uri = 'relay://Relay.Internal:8443/srv-local?key=pubKey123&security=protected';
    const link = `https://paseo.example.com/#connect=${encodeURIComponent(uri)}`;

    const parsed = parsePairingLink(link);
    expect(parsed.serverId).toBe('srv-local');
    expect(parsed.relayEndpoint).toBe('relay.internal:8443');
    expect(parsed.useTls).toBe(false);
    expect(parsed.minimumSecurityMode).toBe('protected');

    const profile = buildHostProfile(parsed);
    expect(profile.label).toBe('srv-local');
    expect(profile.connections[0].id).toBe('relay:relay.internal:8443');
  });

  it('defaults useTls on #offer links by port 443 when useTls is omitted', () => {
    const tlsLink = makeOfferLink({
      v: 2,
      serverId: 'srv-a',
      daemonPublicKeyB64: 'pkA',
      relay: { endpoint: 'relay.paseo.sh:443' },
    });
    expect(parsePairingLink(tlsLink).useTls).toBe(true);

    const plainLink = makeOfferLink({
      v: 2,
      serverId: 'srv-b',
      daemonPublicKeyB64: 'pkB',
      relay: { endpoint: '127.0.0.1:8080' },
    });
    expect(parsePairingLink(plainLink).useTls).toBe(false);
    const plainProfile = buildHostProfile(parsePairingLink(plainLink));
    expect('minimumSecurityMode' in plainProfile.connections[0]).toBe(false);
  });

  it('rejects pairing links containing an embedded password or invalid offer payloads', () => {
    const withQueryPassword = makeOfferLink({
      v: 2,
      serverId: 'srv-1',
      daemonPublicKeyB64: 'pk1',
      relay: { endpoint: 'relay.paseo.sh:443' },
    });
    expect(() => parsePairingLink(`${withQueryPassword}&password=secret`)).toThrow();
    expect(() =>
      parsePairingLink(
        'https://paseo.example.com/#connect=' +
          encodeURIComponent('relay://relay.paseo.sh:443/srv-1?key=pk1&password=secret&ssl=true'),
      ),
    ).toThrow();
    expect(() =>
      parsePairingLink(
        makeOfferLink({
          v: 2,
          serverId: 'srv-1',
          daemonPublicKeyB64: 'pk1',
          password: 'secret',
          relay: { endpoint: 'relay.paseo.sh:443' },
        }),
      ),
    ).toThrow();
    expect(() =>
      parsePairingLink(
        makeOfferLink({
          v: 1,
          serverId: 'srv-1',
          daemonPublicKeyB64: 'pk1',
          relay: { endpoint: 'relay.paseo.sh:443' },
        }),
      ),
    ).toThrow();
    expect(() => parsePairingLink('https://paseo.example.com/')).toThrow();
  });
});
