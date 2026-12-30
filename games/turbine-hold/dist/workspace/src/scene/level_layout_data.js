/**
 * S04 关卡布局常量（逐项转写自 design/level_layout.json）
 * 米制：Y 向上，+X 东，-Z 北（敌方来袭），+Z 南（玩家控制平台）；bounds = [minX, minZ, maxX, maxZ]
 */
export const LAYOUT = {
  bounds: [-22, -26, 22, 26],
  floor: 0,
  ceiling: 16,
  playerSpawn: [0, 4.5, 19.5],
  ramps: [
    { id: 'ramp_center_to_control', start: [0, 1.2, 9], end: [0, 4.5, 16], width: 4 },
    { id: 'ramp_floor_to_service_w', start: [-10.5, 0, 4.5], end: [-7, 1.2, 4.5], width: 3 },
    { id: 'ramp_floor_to_service_e', start: [10.5, 0, 4.5], end: [7, 1.2, 4.5], width: 3 },
    { id: 'ramp_floor_to_east_walkway', start: [15.5, 0, -24], end: [15.5, 3.6, -16], width: 4 },
    { id: 'ramp_floor_to_west_gallery', start: [-17.5, 0, -24], end: [-17.5, 3, -18], width: 4 },
    { id: 'ramp_east_walkway_to_control', start: [13, 3.6, 19], end: [10, 4.5, 19], width: 3 },
    { id: 'ramp_west_gallery_to_control', start: [-15, 3, 19], end: [-10, 4.5, 19], width: 3 }
  ],
  // 9 个掩体簇：full = 2.2m 配电柜全掩体，half = 1.1m 钢制料箱半掩体（rotation_y_deg 均为 0）
  cover: [
    { id: 'C1', center: [0, 0, -20], full: [[0, 0, -21.5]], half: [[-6, 0, -18], [6, 0, -18], [-11, 0, -23], [11, 0, -23], [-8, 0, -12.5], [8, 0, -12.5]] },
    { id: 'C2', center: [-18, 0, -6], full: [[-19.5, 0, -12]], half: [[-17.5, 0, -6], [-18.5, 0, -1], [-18.8, 0, -8.5], [-13.5, 0, -11.5]] },
    { id: 'C3', center: [16, 0, -6], full: [[12, 0, -6]], half: [[15.5, 0, -13.5], [19.2, 0, -10], [18.5, 0, -1], [19, 0, -5], [14.5, 0, -1.5]] },
    { id: 'C4', center: [0, 1.2, 4.5], full: [[0, 1.2, 3]], half: [[-4.5, 1.2, 6.5], [4.5, 1.2, 6.5]] },
    { id: 'C5', center: [0, 0, 11], full: [[-11, 0, 10], [11, 0, 10]], half: [[-11, 0, 3], [11, 0, 3], [-18.5, 0, 6], [18.5, 0, 6], [-6, 0, 12.5], [6, 0, 12.5], [-15, 0, 13], [15, 0, 13]] },
    { id: 'C6', center: [0, 0, 21], full: [[0, 0, 23]], half: [[-5, 0, 19], [5, 0, 19], [-13, 0, 22], [13, 0, 22]] },
    { id: 'C7', center: [0, 4.5, 17], full: [[-6, 4.5, 22]], half: [[-7.5, 4.5, 16.7], [-4, 4.5, 16.7], [4, 4.5, 16.7], [7.5, 4.5, 16.7], [6, 4.5, 22]] },
    { id: 'C8', center: [15.5, 3.6, 0], full: [[15.5, 3.6, 12]], half: [[15.5, 3.6, -6], [15.5, 3.6, 4]] },
    { id: 'C9', center: [-17.5, 3, 0], full: [[-17.5, 3, 12]], half: [[-17.5, 3, -8], [-17.5, 3, 2]] }
  ],
  // [id, minX, minY, minZ, maxX, maxY, maxZ]
  occluders: [
    ['occ_turbine_set', -15.4, 0, -7.6, 9.4, 7.6, -0.4],
    ['occ_exhaust_stack', -1.4, 7.6, -5.4, 1.4, 16, -2.6],
    ['occ_control_core', -2.6, 4.5, 21.6, 2.6, 7, 23.8],
    ['occ_steam_manifold', -2.2, 0, -14.6, 2.2, 2.4, -12.4],
    ['occ_gate_leaf_west', -5, 0, -26, -2.2, 6, -25],
    ['occ_gate_leaf_east', 2.2, 0, -26, 5, 6, -25],
    ['occ_pipe_rack_west', -21.9, 0, -14, -20.7, 4.2, 10],
    ['occ_pipe_rack_east', 20.7, 0, -14, 21.9, 4.2, 10],
    ['occ_duct_run_west', -21.9, 6.2, -16, -20.6, 8, 12],
    ['occ_crane_bridge_north', -22, 11.6, -13.6, 22, 13.8, -10.4],
    ['occ_crane_bridge_south', -22, 11.6, 2.4, 22, 13.8, 5.6],
    ['occ_coolant_tank_sw', -21.5, 0, 22, -17.5, 3.4, 25.5],
    ['occ_coolant_tank_se', 17.5, 0, 22, 21.5, 3.4, 25.5],
    ['occ_column_1', -9.45, 0, 16.55, -8.55, 4, 17.45],
    ['occ_column_2', -9.45, 0, 24.55, -8.55, 4, 25.45],
    ['occ_column_3', -3.45, 0, 16.55, -2.55, 4, 17.45],
    ['occ_column_4', -3.45, 0, 24.55, -2.55, 4, 25.45],
    ['occ_column_5', 2.55, 0, 16.55, 3.45, 4, 17.45],
    ['occ_column_6', 2.55, 0, 24.55, 3.45, 4, 25.45],
    ['occ_column_7', 8.55, 0, 16.55, 9.45, 4, 17.45],
    ['occ_column_8', 8.55, 0, 24.55, 9.45, 4, 25.45]
  ],
  // 地面积水区（center = [x, z]）
  puddleZones: [
    { id: 'puddle_gate_apron', center: [0, -19], radius: 6, moisture: 0.9 },
    { id: 'puddle_turbine_east', center: [13, -3], radius: 4.5, moisture: 0.85 },
    { id: 'puddle_turbine_west', center: [-18, -4], radius: 4, moisture: 0.8 },
    { id: 'puddle_mid_west', center: [-8, 12], radius: 3.5, moisture: 0.75 },
    { id: 'puddle_mid_east', center: [8, 12], radius: 3.5, moisture: 0.75 },
    { id: 'puddle_under_deck', center: [0, 20], radius: 4.5, moisture: 0.7 },
    { id: 'puddle_north_west', center: [-13, -16], radius: 3.5, moisture: 0.8 }
  ],
  probeZones: [
    { id: 'zone_hall_main', position: [0, 6, -2], radius: 26 },
    { id: 'zone_control_deck', position: [0, 6.2, 20], radius: 9 },
    { id: 'zone_breach_gate', position: [0, 3.5, -23], radius: 8 }
  ]
}

// 导流槽占位（2m × 6m，与 2m 地砖网格对齐）：[minX, minZ, maxX, maxZ]
export const DRAIN_RECTS = [
  [-10, -22, -8, -16],
  [8, -22, 10, -16],
  [-6, -14, -4, -8],
  [10, -4, 12, 2],
  [-14, 2, -12, 8],
  [2, 10, 4, 16]
]

// 混凝土垫层（无花纹钢板覆盖的裸地）：[minX, minZ, maxX, maxZ]
export const CONCRETE_RECTS = [
  [-22, -26, -20, 26],
  [20, -26, 22, 26],
  [-22, -26, 22, -24],
  [-22, 24, 22, 26],
  [-16, -8, 10, 0],
  [-8, 0, 8, 10],
  [16, 20, 22, 26],
  [-22, 20, -16, 26]
]
