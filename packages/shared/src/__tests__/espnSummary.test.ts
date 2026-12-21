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

  it('parses NFL drives, full plays, and player box score totals while skipping empty categories', () => {
    const parsed = parseEspnMatchSummary('football', {
      header: {
        competitions: [
          {
            competitors: [
              { homeAway: 'home', team: { id: '24', abbreviation: 'LAC', displayName: 'LA Chargers' } },
              { homeAway: 'away', team: { id: '25', abbreviation: 'SF', displayName: 'San Francisco 49ers' } },
            ],
          },
        ],
      },
      drives: {
        previous: [
          {
            id: 'd1',
            team: { id: '25', abbreviation: 'SF', displayName: 'San Francisco 49ers' },
            description: '2 plays, 60 yards, 0:52',
            displayResult: 'Touchdown',
            isScore: true,
            plays: [
              {
                id: 'p1',
                text: 'B. Purdy pass short left to G. Kittle for 18 yards.',
                clock: { displayValue: '12:40' },
                period: { number: 1 },
                scoringPlay: false,
                homeScore: 0,
                awayScore: 0,
                start: { downDistanceText: '1st & 10 at SF 40' },
                type: { text: 'Pass Reception' },
              },
              {
                id: 'p2',
                text: 'B. Purdy pass deep middle to B. Aiyuk for 42 yards, TOUCHDOWN.',
                clock: { displayValue: '11:48' },
                period: { number: 1 },
                scoringPlay: true,
                homeScore: 0,
                awayScore: 7,
                start: { downDistanceText: '1st & 10 at LAC 42' },
                type: { text: 'Passing Touchdown' },
              },
            ],
          },
        ],
      },
      boxscore: {
        players: [
          {
            team: { id: '25', abbreviation: 'SF', displayName: 'San Francisco 49ers' },
            statistics: [
              {
                name: 'passing',
                labels: ['C/ATT', 'YDS', 'TD', 'INT'],
                athletes: [
                  {
                    athlete: {
                      id: '4361741',
                      displayName: 'Brock Purdy',
                      jersey: '13',
                      position: { abbreviation: 'QB' },
                    },
                    starter: true,
                    stats: ['18/25', '248', '2', '0'],
                  },
                ],
                totals: ['18/25', '248', '2', '0'],
              },
              {
                name: 'interceptions',
                labels: ['INT', 'YDS', 'TD'],
                athletes: [],
                totals: [],
              },
            ],
          },
          {
            team: { id: '24', abbreviation: 'LAC', displayName: 'LA Chargers' },
            statistics: [
              {
                name: 'rushing',
                labels: ['CAR', 'YDS', 'TD'],
                athletes: [
                  {
                    athlete: {
                      id: '4242335',
                      displayName: 'J.K. Dobbins',
                      jersey: '27',
                      position: { abbreviation: 'RB' },
                    },
                    starter: true,
                    stats: ['14', '68', '1'],
                  },
                ],
                totals: ['14', '68', '1'],
              },
            ],
          },
        ],
      },
    });

    expect(parsed.drives).toHaveLength(1);
    expect(parsed.drives?.[0]).toMatchObject({
      id: 'd1',
      team: 'away',
      teamAbbr: 'SF',
      result: 'Touchdown',
      isScore: true,
      description: '2 plays, 60 yards, 0:52',
    });
    expect(parsed.drives?.[0].plays).toHaveLength(2);
    expect(parsed.drives?.[0].plays[0].text).toContain('G. Kittle');
    expect(parsed.drives?.[0].plays[1].isScoring).toBe(true);
    // Flat plays list is newest-first
    expect(parsed.plays?.map((p) => p.id)).toEqual(['p2', 'p1']);
    expect(parsed.plays?.[0]).toMatchObject({
      period: 'Q1',
      clock: '11:48',
      downDistance: '1st & 10 at LAC 42',
      awayScore: 7,
      homeScore: 0,
      isScoring: true,
    });

    expect(parsed.boxScore).toHaveLength(2);
    expect(parsed.boxScore?.[0].side).toBe('away');
    expect(parsed.boxScore?.[0].categories.map((c) => c.name)).toEqual(['passing']);
    expect(parsed.boxScore?.[0].categories[0].rows[0]).toMatchObject({
      name: 'Brock Purdy',
      jersey: '13',
      position: 'QB',
      starter: true,
      stats: ['18/25', '248', '2', '0'],
    });
    expect(parsed.boxScore?.[0].categories[0].totals).toEqual(['18/25', '248', '2', '0']);
    expect(parsed.boxScore?.[1].side).toBe('home');
    expect(parsed.boxScore?.[1].categories[0].label).toBe('Rushing');
  });

  it('parses flat NBA plays in newest-first order with period and score snapshots', () => {
    const parsed = parseEspnMatchSummary('basketball', {
      header: {
        competitions: [
          {
            competitors: [
              { homeAway: 'home', team: { id: '13', abbreviation: 'LAL', displayName: 'Lakers' } },
              { homeAway: 'away', team: { id: '2', abbreviation: 'BOS', displayName: 'Celtics' } },
            ],
          },
        ],
      },
      plays: [
        {
          id: 'np1',
          text: 'J. Tatum makes 26-foot three point jumper.',
          clock: { displayValue: '1:12' },
          period: { number: 4 },
          scoringPlay: true,
          homeScore: 108,
          awayScore: 111,
          team: { id: '2' },
        },
        {
          id: 'np2',
          text: 'L. James misses driving layup.',
          clock: { displayValue: '0:54' },
          period: { number: 4 },
          scoringPlay: false,
          homeScore: 108,
          awayScore: 111,
          team: { id: '13' },
        },
      ],
    });

    expect(parsed.drives).toBeUndefined();
    expect(parsed.plays?.map((p) => p.id)).toEqual(['np2', 'np1']);
    expect(parsed.plays?.[0]).toMatchObject({
      period: 'Q4',
      clock: '0:54',
      team: 'home',
      teamAbbr: 'LAL',
      isScoring: false,
      homeScore: 108,
      awayScore: 111,
    });
    expect(parsed.plays?.[1]).toMatchObject({
      period: 'Q4',
      team: 'away',
      teamAbbr: 'BOS',
      isScoring: true,
    });
  });
});
