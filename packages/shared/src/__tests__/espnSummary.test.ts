import { describe, expect, it } from 'vitest';
import { parseEspnMatchSummary } from '../espnSummary.js';

describe('parseEspnMatchSummary', () => {
  it('parses NFL football stats, periods, and leaders without fake soccer defaults', () => {
    const mockNfl = {
      header: {
        competitions: [
          {
            competitors: [
              {
                homeAway: 'home',
                team: { id: '21' },
                linescores: [{ displayValue: '7' }, { displayValue: '10' }, { displayValue: '7' }, { displayValue: '3' }],
              },
              {
                homeAway: 'away',
                team: { id: '26' },
                linescores: [{ displayValue: '0' }, { displayValue: '14' }, { displayValue: '3' }, { displayValue: '7' }],
              },
            ],
            broadcasts: [{ names: ['FOX', 'NFL+'] }],
          },
        ],
      },
      boxscore: {
        teams: [
          {
            homeAway: 'home',
            team: { id: '21' },
            statistics: [
              { name: 'totalYards', label: 'Total Yards', displayValue: '382' },
              { name: 'netPassingYards', label: 'Passing', displayValue: '240' },
              { name: 'rushingYards', label: 'Rushing', displayValue: '142' },
              { name: 'firstDowns', label: '1st Downs', displayValue: '22' },
              { name: 'turnovers', label: 'Turnovers', displayValue: '1' },
              { name: 'possessionTime', label: 'Possession', displayValue: '31:15' },
            ],
          },
          {
            homeAway: 'away',
            team: { id: '26' },
            statistics: [
              { name: 'totalYards', label: 'Total Yards', displayValue: '310' },
              { name: 'netPassingYards', label: 'Passing', displayValue: '215' },
              { name: 'rushingYards', label: 'Rushing', displayValue: '95' },
              { name: 'firstDowns', label: '1st Downs', displayValue: '18' },
              { name: 'turnovers', label: 'Turnovers', displayValue: '2' },
              { name: 'possessionTime', label: 'Possession', displayValue: '28:45' },
            ],
          },
        ],
      },
      leaders: [
        {
          homeAway: 'home',
          team: { id: '21' },
          leaders: [
            {
              displayName: 'Passing',
              leaders: [
                {
                  displayValue: '240 YDS, 2 TD',
                  athlete: { shortName: 'J. Hurts', position: { abbreviation: 'QB' }, jersey: '1' },
                },
              ],
            },
          ],
        },
        {
          homeAway: 'away',
          team: { id: '26' },
          leaders: [
            {
              displayName: 'Passing',
              leaders: [
                {
                  displayValue: '215 YDS, 1 TD',
                  athlete: { shortName: 'G. Smith', position: { abbreviation: 'QB' }, jersey: '7' },
                },
              ],
            },
          ],
        },
      ],
      gameInfo: {
        venue: { fullName: 'Lincoln Financial Field' },
      },
    };

    const parsed = parseEspnMatchSummary('football', mockNfl);
    expect(parsed.sport).toBe('football');
    expect(parsed.soccerStats).toBeUndefined();
    expect(parsed.soccerLineups).toBeUndefined();
    expect(parsed.venue).toBe('Lincoln Financial Field');
    expect(parsed.broadcast).toBe('FOX, NFL+');
    expect(parsed.periodScores.map((p) => p.label)).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
    expect(parsed.periodScores[0]).toEqual({ label: 'Q1', home: '7', away: '0' });
    expect(parsed.teamStats[0]).toMatchObject({
      key: 'totalyards',
      label: 'Total Yards',
      home: '382',
      away: '310',
      homeValue: 382,
      awayValue: 310,
    });
    expect(parsed.teamStats.some((s) => /corner|offside/i.test(s.label))).toBe(false);
    expect(parsed.leaders[0]?.home?.name).toBe('J. Hurts');
    expect(parsed.leaders[0]?.away?.name).toBe('G. Smith');
  });

  it('parses NBA basketball and NHL hockey with authentic period labels', () => {
    const nba = parseEspnMatchSummary('basketball', {
      header: {
        competitions: [
          {
            competitors: [
              { homeAway: 'home', team: { id: '1' }, linescores: [{ value: 28 }, { value: 30 }] },
              { homeAway: 'away', team: { id: '2' }, linescores: [{ value: 24 }, { value: 26 }] },
            ],
          },
        ],
      },
      boxscore: {
        teams: [
          {
            homeAway: 'home',
            team: { id: '1' },
            statistics: [{ name: 'fieldGoalPct', displayValue: '52.4%' }],
          },
          {
            homeAway: 'away',
            team: { id: '2' },
            statistics: [{ name: 'fieldGoalPct', displayValue: '46.1%' }],
          },
        ],
      },
    });
    expect(nba.periodScores.map((p) => p.label)).toEqual(['Q1', 'Q2']);
    expect(nba.teamStats[0]?.label).toBe('FG%');

    const nhl = parseEspnMatchSummary('hockey', {
      header: {
        competitions: [
          {
            competitors: [
              { homeAway: 'home', team: { id: '1' }, linescores: [{ value: 1 }, { value: 2 }, { value: 1 }, { value: 1 }] },
              { homeAway: 'away', team: { id: '2' }, linescores: [{ value: 0 }, { value: 2 }, { value: 2 }, { value: 0 }] },
            ],
          },
        ],
      },
    });
    expect(nhl.periodScores.map((p) => p.label)).toEqual(['P1', 'P2', 'P3', 'OT']);
  });

  it('populates soccerStats only for soccer when real stats exist', () => {
    const soccer = parseEspnMatchSummary('soccer', {
      boxscore: {
        teams: [
          {
            homeAway: 'home',
            team: { id: '1' },
            statistics: [
              { name: 'possessionPct', displayValue: '61' },
              { name: 'totalShots', displayValue: '14' },
              { name: 'shotsOnTarget', displayValue: '6' },
              { name: 'wonCorners', displayValue: '7' },
            ],
          },
          {
            homeAway: 'away',
            team: { id: '2' },
            statistics: [
              { name: 'possessionPct', displayValue: '39' },
              { name: 'totalShots', displayValue: '8' },
              { name: 'shotsOnTarget', displayValue: '2' },
              { name: 'wonCorners', displayValue: '3' },
            ],
          },
        ],
      },
    });
    expect(soccer.soccerStats?.possessionHome).toBe(61);
    expect(soccer.soccerStats?.shotsHome).toBe(14);
    expect(soccer.soccerStats?.cornersAway).toBe(3);
  });

  it('returns empty arrays for pre-game or null payloads', () => {
    const empty = parseEspnMatchSummary('football', null);
    expect(empty.teamStats).toEqual([]);
    expect(empty.periodScores).toEqual([]);
    expect(empty.leaders).toEqual([]);
    expect(empty.soccerStats).toBeUndefined();
  });

  it('sorts overall standings by most wins descending and preserves division groups', () => {
    const parsed = parseEspnMatchSummary('football', {
      standings: {
        groups: [
          {
            header: 'NFC North',
            standings: {
              entries: [
                { id: '1', team: 'Green Bay', stats: [{ name: 'wins', value: 7 }, { name: 'losses', value: 6 }] },
                { id: '2', team: 'Chicago', stats: [{ name: 'wins', value: 11 }, { name: 'losses', value: 2 }] },
                { id: '3', team: 'Detroit', stats: [{ name: 'wins', value: 10 }, { name: 'losses', value: 3 }] },
              ],
            },
          },
          {
            header: 'AFC East',
            standings: {
              entries: [
                { id: '4', team: 'New England', stats: [{ name: 'wins', value: 7 }, { name: 'losses', value: 6 }] },
                { id: '5', team: 'Buffalo', stats: [{ name: 'wins', value: 11 }, { name: 'losses', value: 2 }] },
                { id: '6', team: 'New York', stats: [{ name: 'wins', value: 4 }, { name: 'losses', value: 9 }] },
              ],
            },
          },
        ],
      },
    });

    expect(parsed.tableGroups?.map((g) => g.name)).toEqual(['NFC North', 'AFC East']);
    expect(parsed.tableGroups?.[0].rows.map((r) => r.teamName)).toEqual([
      'Chicago',
      'Detroit',
      'Green Bay',
    ]);
    expect(parsed.tableGroups?.[0].rows.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(parsed.table.map((r) => r.won)).toEqual([11, 11, 10, 7, 7, 4]);
    expect(parsed.table.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
