// Per season: the position's PFF grades first, then its stats.
export const COLUMNS = {
  QB: { grades: [['grades_pass', 'Pass'], ['grades_run', 'Run']],
    stats: [['attempts', 'Att'], ['completions', 'Cmp'], ['yards', 'Yds'], ['touchdowns', 'TD'], ['interceptions', 'INT'], ['big_time_throws', 'BTT'], ['turnover_worthy_plays', 'TWP']] },
  RB: { grades: [['grades_run', 'Run'], ['grades_pass_route', 'Receiving'], ['grades_run_block', 'Run blk']],
    stats: [['attempts', 'Att'], ['yards', 'Yds'], ['ypa', 'YPA'], ['touchdowns', 'TD'], ['avoided_tackles', 'Avoided tkl'], ['receptions', 'Rec'], ['rec_yards', 'Rec yds']] },
  WR: { grades: [['grades_pass_route', 'Receiving'], ['grades_run_block', 'Run blk'], ['grades_hands_drop', 'Hands']],
    stats: [['targets', 'Tgt'], ['receptions', 'Rec'], ['yards', 'Yds'], ['touchdowns', 'TD'], ['yprr', 'YPRR'], ['drops', 'Drops']] },
  OL: { grades: [['grades_pass_block', 'Pass blk'], ['grades_run_block', 'Run blk']],
    stats: [['snap_counts_pass_block', 'PB snaps'], ['pressures_allowed', 'Pressures'], ['sacks_allowed', 'Sacks'], ['pbe', 'PBE']] },
  defense: { grades: [['grades_run_defense', 'Run D'], ['grades_pass_rush_defense', 'Pass rush'], ['grades_coverage_defense', 'Coverage'], ['grades_tackle', 'Tackling']],
    stats: [['tackles', 'Tkl'], ['stops', 'Stops'], ['sacks', 'Sacks'], ['total_pressures', 'Pressures'], ['interceptions', 'INT'], ['pass_break_ups', 'PBU']] },
  kicker: { grades: [], stats: [['total_made', 'FGM'], ['total_attempts', 'FGA'], ['total_percent', 'FG%'], ['fifty_made', '50+'], ['pat_percent', 'XP%']] },
  punter: { grades: [], stats: [['attempts', 'Punts'], ['average_yards_per_attempt', 'Avg'], ['average_net_yards', 'Net'], ['inside_twenties', 'In 20'], ['average_hangtime', 'Hang']] },
  longsnap: { grades: [['grades_misc_st', 'ST']], stats: [['snap_counts_field_goal', 'FG snaps'], ['snap_counts_punt_coverage', 'Punt snaps']] },
};
export const columnsFor = (career, position) => {
  if (career.unit !== 'offense') return COLUMNS[career.unit];
  if (position === 'QB') return COLUMNS.QB;
  if (['RB', 'HB', 'FB'].includes(position)) return COLUMNS.RB;
  if (['WR', 'TE'].includes(position)) return COLUMNS.WR;
  return COLUMNS.OL;
};


// Every stat key the career table can show (for trimming stored careers).
export const CAREER_KEYS = [...new Set(Object.values(COLUMNS).flatMap((c) => [...c.grades, ...c.stats].map(([k]) => k)))];
