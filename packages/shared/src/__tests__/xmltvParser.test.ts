import { describe, expect, it } from 'vitest';
import {
  normalizeEpgChannelId,
  normalizeEpgChannelName,
  parseXmltvEpg,
} from '../index.js';

function fmtXmltv(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())} +0000`;
}

describe('xmltvParser normalizers & A-Z filtering', () => {
  it('strips @feed suffixes from tvg-id and quality/geo tags from display names', () => {
    expect(normalizeEpgChannelId('ACCDigitalNetwork.us@SD')).toBe('accdigitalnetwork.us');
    expect(normalizeEpgChannelId('3TV.us@KTVK')).toBe('3tv.us');
    expect(normalizeEpgChannelName('3TV (1080p) [Geo-blocked]')).toBe('3tv');
    expect(normalizeEpgChannelName('US: ACC Digital Network HD (720p) [Not 24/7]')).toBe(
      'acc digital network',
    );
  });

  it('matches normalized tvg-ids and secondary display-names across A-Z with per-channel cap', () => {
    const now = Date.now();
    const s = (offsetMin: number) => fmtXmltv(now + offsetMin * 60_000);

    const xml = `
      <tv>
        <channel id="ACCDigitalNetwork.us">
          <display-name>ACC Network</display-name>
        </channel>
        <channel id="sports.ch">
          <display-name>101 Sports HD</display-name>
          <display-name>Sports Channel</display-name>
        </channel>
        <channel id="zeta.us">
          <display-name>Zeta TV</display-name>
        </channel>
        <programme channel="ACCDigitalNetwork.us" start="${s(-10)}" stop="${s(50)}"><title>College Game</title></programme>
        <programme channel="ACCDigitalNetwork.us" start="${s(50)}" stop="${s(110)}"><title>Postgame</title></programme>
        <programme channel="ACCDigitalNetwork.us" start="${s(110)}" stop="${s(170)}"><title>Encore</title></programme>
        <programme channel="sports.ch" start="${s(-10)}" stop="${s(50)}"><title>Live Match</title></programme>
        <programme channel="zeta.us" start="${s(-10)}" stop="${s(50)}"><title>Zeta Late Show</title></programme>
      </tv>
    `;

    const res = parseXmltvEpg(xml, {
      windowStartMs: now - 3_600_000,
      windowEndMs: now + 6 * 3_600_000,
      channelIds: new Set(['ACCDigitalNetwork.us@SD', 'zeta.us@HD']),
      channelNames: new Set(['Sports Channel (1080p)']),
      maxProgramsPerChannel: 2,
      maxPrograms: 100,
    });

    expect(res.programsByChannel['ACCDigitalNetwork.us']).toHaveLength(2);
    expect(res.programsByChannel['sports.ch']?.[0]?.title).toBe('Live Match');
    expect(res.programsByChannel['zeta.us']?.[0]?.title).toBe('Zeta Late Show');
    expect(res.channelDisplayNames['sports channel']).toBe('sports.ch');
  });
});
