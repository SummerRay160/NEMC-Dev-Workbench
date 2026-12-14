/** MCP 工具列表的界面文本：机器翻译，未经人工复审，不确定准确性。 */
import studioToolsEn from './mcp-tools-studio.en-US'

export default {
  workbench_status: {
    title: 'Workbench status',
    desc: 'Whether the account, library, MCDK, dev packs and Tracy are ready'
  },
  storage_overview: {
    title: 'Storage overview',
    desc: 'Storage root path and disk usage of test data, toolkits, logs and caches'
  },
  projects_list: {
    title: 'List projects',
    desc: 'Type, version, path, Git state and prerequisites of local projects'
  },
  project_detail: {
    title: 'Project details',
    desc: 'Packs and manifest dependencies, prerequisites, Git changes, platform bindings'
  },
  project_create: {
    title: 'Create project',
    desc: 'Create a new addon, map or texture project in the library'
  },
  project_add_dependency: {
    title: 'Add a prerequisite',
    desc: 'Writes .mcwb and the manifest dependencies of the packs'
  },
  project_remove_dependency: {
    title: 'Remove a prerequisite',
    desc: 'Also removes it from the manifest dependencies'
  },
  project_update_info: {
    title: 'Edit project info',
    desc: 'Name, description and tags (.mcwb)'
  },
  project_update_packs: {
    title: 'Edit packs and version',
    desc: 'Name, description and version in each manifest'
  },
  project_pack_add: {
    title: 'Add a pack',
    desc: 'Create a behavior or resource pack and update .mcwb'
  },
  project_pack_remove: {
    title: 'Remove a pack',
    desc: 'Move a pack folder to the recycle bin and remove it from .mcwb'
  },
  project_rescan_packs: {
    title: 'Rescan packs',
    desc: 'Rescan project manifests and refresh the .mcwb pack list'
  },
  project_pack_lists_sync: {
    title: 'Sync world pack lists',
    desc: 'Update world_behavior_packs.json and world_resource_packs.json'
  },
  project_world_create: {
    title: 'Create project world',
    desc: 'Create an initial world for a map or lobby project'
  },
  project_world_update: {
    title: 'Update project world',
    desc: 'Edit level.dat and levelname.txt world settings and rules'
  },
  project_uuid_plan: {
    title: 'Preview UUID regeneration',
    desc: 'Inspect affected files and dependent projects before regenerating UUIDs'
  },
  project_uuid_regenerate: {
    title: 'Regenerate pack UUIDs',
    desc: 'Regenerate header/module UUIDs and update dependent projects'
  },
  project_bind: {
    title: 'Bind platform item',
    desc: 'Link a local project to a developer platform item'
  },
  project_unbind: {
    title: 'Unbind platform item',
    desc: 'Remove the link between a local project and a platform item'
  },
  project_git_init: {
    title: 'Init Git repository',
    desc: 'Initialize a Git repository for the local project'
  },
  project_set_remote: { title: 'Set the Git remote', desc: 'Set or remove origin' },
  project_git_commit: {
    title: 'Git commit',
    desc: 'Stage and commit changes in the project repository'
  },
  project_git_push: { title: 'Git push', desc: 'Push the current branch to origin' },
  project_set_cover: {
    title: 'Set the project cover',
    desc: 'Pack icon, preset gradient or platform item icon'
  },
  project_review: {
    title: 'Simulated review',
    desc: 'Check the package a push would upload, following the inferred review flow'
  },
  project_review_result: {
    title: 'Simulated review result',
    desc: 'The last simulated review result and the progress of a running one'
  },
  project_remove: {
    title: 'Unregister project',
    desc: 'Remove the project from the workbench without deleting files'
  },
  project_delete: {
    title: 'Delete project',
    desc: 'Move a library project directory to the system recycle bin'
  },
  ...studioToolsEn,
  testing_saves: {
    title: 'Test saves',
    desc: 'Saves, run state, snapshots and the MCDK session name'
  },
  testing_save: {
    title: 'Create or edit test save',
    desc: 'Create a test save without launching or edit an existing save'
  },
  testing_launch: { title: 'Launch a test', desc: 'Create or relaunch a test save' },
  testing_stop: { title: 'Stop a test', desc: 'End the running game' },
  testing_reload: {
    title: 'Live reload',
    desc: 'Scripts, resources, shaders, materials and particles'
  },
  testing_logs: {
    title: 'Test logs',
    desc: 'Full session log, errors only or incremental reads'
  },
  testing_wait_log: {
    title: 'Wait for log match',
    desc: 'Wait off-sandbox until the full session log matches a pattern'
  },
  testing_log_history: {
    title: 'Run log history',
    desc: 'List saved historical run log files of a project'
  },
  testing_execute: { title: 'Run code', desc: 'Run Python 2 code on the client or server' },
  testing_jsonui: { title: 'JSON UI inspector', desc: 'Open screens and the control tree' },
  testing_screenshot: {
    title: 'Capture game screenshot',
    desc: 'Call capture_game_window off-sandbox and return the game image'
  },
  testing_mcdk_input: {
    title: 'Simulate game input',
    desc: 'Call MCDK mc_input off-sandbox to simulate keyboard/mouse input'
  },
  testing_mcdk_call: {
    title: 'Call MCDK tool',
    desc: 'Call any MCDK or plugin tool on a running test instance off-sandbox'
  },
  testing_perf_start: { title: 'Start a profile', desc: 'Native profiling' },
  testing_perf_result: { title: 'Profile results', desc: 'Captures and hotspot functions' },
  testing_snapshot: { title: 'Create a snapshot', desc: "Copy the test save's world" },
  testing_restore: {
    title: 'Restore a snapshot',
    desc: 'Replace the current world with a snapshot'
  },
  testing_copy: {
    title: 'Copy test save',
    desc: 'Duplicate a test save and its world directory'
  },
  testing_write_back: {
    title: 'Write test world back',
    desc: 'Write the test world back to a map or lobby project'
  },
  testing_debug_config: {
    title: 'Write VS Code debug config',
    desc: 'Write ModPC debugger attach config into .vscode/launch.json'
  },
  testing_delete: {
    title: 'Delete a test save',
    desc: 'Deletes the world, isolated folder and run logs'
  },
  mcdk_options: {
    title: 'Read MCDK options',
    desc: 'Read global MCDK launch, hot-reload and debugger options'
  },
  mcdk_options_update: {
    title: 'Update MCDK options',
    desc: 'Partially update global MCDK launch, hot-reload and debugger options'
  },
  mcdk_cli: {
    title: 'Run MCDK CLI',
    desc: 'Controlled off-sandbox mcdk.exe passthrough (blocks dc_* flags)'
  },
  platform_items: {
    title: 'Platform items',
    desc: 'Status, category, pricing and dates of items'
  },
  platform_item_detail: {
    title: 'Item details',
    desc: 'Version, category, tags and description'
  },
  platform_editor_item: {
    title: 'Item editor fields',
    desc: 'Read full editable form fields and media slots of a PE item'
  },
  platform_review_feedback: { title: 'Review feedback', desc: 'Feedback from the latest review' },
  platform_player_feedback: { title: 'Player feedback', desc: 'Problem reports from players' },
  platform_refund_feedback: {
    title: 'Player refund feedback',
    desc: 'Detailed per-order player refund reason records'
  },
  platform_comments: { title: 'Player comments', desc: 'Ratings, content and reply state' },
  platform_messages: { title: 'System messages', desc: 'Message list and bodies' },
  platform_developer: {
    title: 'Developer overview',
    desc: 'Level, contribution and credit score'
  },
  platform_combos: {
    title: 'Combo packages',
    desc: 'List PE combo packages of the current account'
  },
  platform_combo_detail: {
    title: 'Combo details',
    desc: 'Read items, discounts and collaboration state of a combo'
  },
  platform_lobbies: {
    title: 'Multiplayer lobbies',
    desc: 'List multiplayer lobbies of the current account'
  },
  platform_lobby_goods: {
    title: 'Lobby goods and groups',
    desc: 'Read goods stock, groups or single goods details of a lobby'
  },
  platform_personas: {
    title: 'Persona skins',
    desc: 'List persona skin resources of the current account'
  },
  platform_persona_detail: {
    title: 'Persona details',
    desc: 'Read details of a persona skin resource'
  },
  platform_promotion_overview: {
    title: 'Promotion overview',
    desc: 'Read available promotion positions, schedules and quotas'
  },
  platform_promotion_applications: {
    title: 'My promotion applications',
    desc: 'Paginated list of promotion applications and bids'
  },
  platform_promotion_report: {
    title: 'Promotion report',
    desc: 'Read performance metrics of a promotion application'
  },
  platform_flash_sale: {
    title: 'Flash sale calendar and history',
    desc: 'Read flash sale schedules and application history'
  },
  platform_discounts: {
    title: 'Discount activities',
    desc: 'Read current discount activities and group eligibility'
  },
  platform_review_activities: {
    title: 'Review activities',
    desc: 'Read platform review/evaluation activities, details and modules'
  },
  platform_batch_gifts: {
    title: 'Batch gift orders',
    desc: 'Read batch gift orders and order details'
  },
  platform_reply_feedback: { title: 'Reply to feedback', desc: 'Public reply as the developer' },
  platform_reply_comment: { title: 'Reply to a comment', desc: 'Public reply as the developer' },
  platform_mark_messages_read: {
    title: 'Mark messages read',
    desc: 'Only the listed messages'
  },
  platform_upload_project_package: {
    title: 'Upload project package',
    desc: 'Pack a local project and upload it as a platform resource package'
  },
  platform_editor_save: {
    title: 'Save platform item',
    desc: 'Create or update a PE item form on the developer platform'
  },
  platform_guide_save: {
    title: 'Save item guide',
    desc: 'Create or update a guide on an existing platform item'
  },
  platform_self_test: {
    title: 'Item self-test',
    desc: 'Start or cancel self-test for a platform item'
  },
  platform_apply_review: {
    title: 'Submit or cancel review',
    desc: 'Submit a platform item for review or cancel an active review'
  },
  platform_online: {
    title: 'Publish or schedule item',
    desc: 'Publish immediately, schedule publishing, or cancel a schedule'
  },
  platform_urgent: {
    title: 'Request urgent review',
    desc: 'Submit an urgent review request for an item under review'
  },
  platform_promotion_submit: {
    title: 'Submit promotion application',
    desc: 'Submit an item to a promotion position and schedule'
  },
  platform_flash_sale_apply: {
    title: 'Apply for flash sale',
    desc: 'Submit an item to a flash sale date with quantity'
  },
  platform_discount_join: {
    title: 'Join or cancel discount',
    desc: 'Enroll items in or remove an item from a discount activity'
  },
  platform_review_activity_join: {
    title: 'Join review activity',
    desc: 'Submit an item to a platform review/evaluation activity'
  },
  stats_overview: {
    title: 'Data overview',
    desc: 'Diamonds and sales this month and yesterday, incentive fund, item counts'
  },
  stats_daily: {
    title: 'Daily data',
    desc: 'Daily totals of all works or daily metrics per item'
  },
  stats_by_item: {
    title: 'Totals by work',
    desc: 'Purchases, sales and income of each work in a range'
  },
  stats_monthly: {
    title: 'Monthly details',
    desc: 'Diamond flow, sharable flow and developer share per month'
  },
  stats_item: { title: 'Item data', desc: 'Comparison with similar works and rating' },
  stats_refunds: { title: 'Refund analysis', desc: 'Refunds and refund reasons per work' },
  stats_performance: {
    title: 'Online performance',
    desc: 'Loading, frame rate, memory and stalling functions on players’ devices'
  },
  stats_rank: {
    title: 'Rankings and hot searches',
    desc: 'PE free, paid, hot, search keyword and new release charts'
  },
  stats_wishlist: { title: 'Wishlist trend', desc: 'Daily wishlist metrics for items' },
  income_settlements: {
    title: 'Income settlements',
    desc: 'Monthly settlement records and income details (CNY)'
  },
  income_orders: {
    title: 'Order statistics',
    desc: "An item's orders, daily totals and refunds"
  },
  docs_search: {
    title: 'Search developer docs',
    desc: 'Search titles and headings of the official docs'
  },
  docs_search_text: {
    title: 'Full-text search developer docs',
    desc: "Find a keyword in the docs' text through the official site's search"
  },
  docs_read: { title: 'Read developer docs', desc: 'Read an official docs page online' }
}
