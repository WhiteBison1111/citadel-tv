import { describe, expect, it } from 'vitest';
import { extractRelatedTitlesFromWikitext } from '../routes/tmdb.js';

describe('extractRelatedTitlesFromWikitext', () => {
  it('extracts direct spin-off Neagley from Reacher infobox', () => {
    const wt = `{{Infobox television
| title = Reacher
| based_on = {{based on|''[[Jack Reacher (novel series)|Jack Reacher]]''|[[Lee Child]]}}
| related = ''[[Neagley]]''
| network = [[Amazon Prime Video]]
}}`;
    expect(extractRelatedTitlesFromWikitext(wt)).toEqual([{ title: 'Neagley', mediaHint: undefined }]);
  });

  it('extracts 9-1-1: Lone Star and 9-1-1: Nashville from 9-1-1 infobox', () => {
    const wt = `{{Infobox television
| title = 9-1-1
| related = {{Plainlist|
*''[[9-1-1: Lone Star]]''
*''[[9-1-1: Nashville]]''
}}
| network = [[ABC (American TV network)|ABC]]
}}`;
    expect(extractRelatedTitlesFromWikitext(wt)).toEqual([
      { title: '9-1-1: Lone Star', mediaHint: undefined },
      { title: '9-1-1: Nashville', mediaHint: undefined },
    ]);
  });

  it('resolves parent show 9-1-1 with TV media hint from 9-1-1: Nashville', () => {
    const wt = `{{Infobox television
| title = 9-1-1: Nashville
| related = {{Plainlist|
* ''[[9-1-1 (TV series)|9-1-1]]''
* ''[[9-1-1: Lone Star]]''
}}
| network = ABC
}}`;
    expect(extractRelatedTitlesFromWikitext(wt)).toEqual([
      { title: '9-1-1', mediaHint: 'tv' },
      { title: '9-1-1: Lone Star', mediaHint: undefined },
    ]);
  });

  it('extracts Breaking Bad spin-offs cleanly', () => {
    const wt = `{{Infobox television
| name = Breaking Bad
| related = {{plainlist|
* ''[[Talking Bad]]''
* ''[[Metástasis]]''
* ''[[Better Call Saul]]''
* ''[[El Camino: A Breaking Bad Movie]]''
}}
| first_aired = 2008
}}`;
    expect(extractRelatedTitlesFromWikitext(wt).map((x) => x.title)).toEqual([
      'Talking Bad',
      'Metástasis',
      'Better Call Saul',
      'El Camino: A Breaking Bad Movie',
    ]);
  });

  it('skips franchise/universe links and returns empty when no related field exists', () => {
    const twd = `{{Infobox television
| name = The Walking Dead
| related = {{Plainlist|
* [[The Walking Dead (franchise)|''The Walking Dead'' (franchise)]]
* ''[[Talking Dead]]''
}}
}}`;
    expect(extractRelatedTitlesFromWikitext(twd)).toEqual([
      { title: 'Talking Dead', mediaHint: undefined },
    ]);

    const doomsday = `{{Infobox film
| name = Avengers: Doomsday
| based_on = [[Marvel Comics]]
}}`;
    expect(extractRelatedTitlesFromWikitext(doomsday)).toEqual([]);
  });

  it('extracts spin-off from lead prose when infobox omits related field', () => {
    const proseOnly = `{{Infobox television
| name = Reacher
| network = [[Amazon Prime Video]]
}}
A spin-off series, ''[[Neagley]]'', premiered on September 16, 2026.`;
    expect(extractRelatedTitlesFromWikitext(proseOnly)).toEqual([
      { title: 'Neagley', mediaHint: undefined },
    ]);
  });
});
