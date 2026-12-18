/** 项目页（工具栏、分组、视图、卡片、右侧面板）与测试存档页，并入 projects：机器翻译，未经人工复审，不确定准确性。 */
export default {
  toolbar: {
    search: 'Search name, category, path or component ID',
    searchHints: {
      name: 'Search project name…',
      category: 'Search category or tag…',
      path: 'Search local path…',
      component: 'Search linked component ID…'
    },
    group: 'Group',
    view: 'View',
    highlight: 'Highlight related'
  },
  filters: {
    all: 'All',
    update: 'Update ready',
    review: 'In review',
    todo: 'To submit / rejected',
    unbound: 'Not linked',
    related: 'Related',
    attention: 'Needs attention'
  },
  groupBy: { time: 'Time', status: 'Status', series: 'Series' },
  views: { grid: 'Cards', list: 'List', graph: 'Graph' },
  groups: {
    time: {
      today: 'Today',
      yesterday: 'Yesterday',
      week: 'Last 7 days',
      month: 'Earlier this month',
      older: 'Older'
    },
    status: {
      update: 'Update ready',
      review: 'In review',
      todo: 'To submit / rejected',
      done: 'Online / approved',
      unbound: 'Not linked',
      other: 'Platform status unknown'
    },
    series: '{name} and others ({n})',
    solo: 'Standalone'
  },
  relations: { depends: 'Dependency' },
  graph: {
    hint: 'Click to select, double-click to open; with highlight on, unrelated projects fade'
  },
  columns: {
    project: 'Project',
    status: 'Status',
    relations: 'Relations',
    version: 'Version',
    git: 'Git',
    modified: 'Modified'
  },
  card: {
    updatable: 'Update {v}',
    unbound: 'Not linked',
    statusUnknown: 'Status unknown',
    depends: 'Uses {n}',
    dependents: 'Used by {n}',
    noRelations: 'No related projects',
    missingDeps: 'Missing prerequisites: {n}'
  },
  inspector: {
    detail: 'Details',
    toggle: 'Side panel',
    collapse: 'Hide side panel',
    expand: 'Show side panel',
    publish: 'Publish',
    bind: 'Link platform',
    loading: 'Loading…',
    repo: 'Local repository',
    branch: 'Branch',
    changes: '{n} changes',
    lastCommit: 'Last commit',
    manifest: 'manifest',
    platform: 'Developer platform',
    componentId: 'Component ID',
    version: 'Version',
    playPlan: 'Play plan',
    joined: 'Joined',
    notJoined: 'Not joined',
    unboundHint:
      'Not linked to a platform component yet. Link one to see its review status and version here.',
    relations: 'Relations',
    noRelations:
      'No relations. Add prerequisites in the project overview; dependencies declared in manifest.json are also detected.',
    dependsOn: 'Uses',
    dependsOnHint: 'this project uses',
    dependedBy: 'Used by',
    dependedByHint: 'uses this project',
    noSaves: 'No test saves'
  },
  time: { now: 'just now', minutes: '{n} min ago', hours: '{n} h ago', days: '{n} d ago' },
  packShort: { behavior: 'BP', resource: 'RP' },
  saves: {
    count: '{n} test worlds',
    emptyTitle: 'No test saves yet',
    emptyDesc:
      'Start a test from Dev test on a project page; worlds created by the game appear here.',
    toProjects: 'Go to Projects',
    openProject: 'Open project',
    unknownProject: 'Removed project'
  }
}
