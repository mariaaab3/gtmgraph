//! GTM graph renderer (Bevy, compiled to WebAssembly).
//!
//! The web app owns the main model and the view agent. It sends this renderer a
//! *scene* (positions, colours, labels, planes, rings, camera goal) as JSON via
//! `set_scene`. The renderer animates from the current form to the new one
//! (morph), draws it, handles orbit/zoom, and reports clicks back to the page
//! through `window.gtmGraphPick(id)`.

use bevy::asset::AssetMetaCheck;
use bevy::core_pipeline::bloom::Bloom;
use bevy::core_pipeline::tonemapping::Tonemapping;
use bevy::input::mouse::{MouseMotion, MouseWheel};
use bevy::prelude::*;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Mutex;
use wasm_bindgen::prelude::*;

static INBOX: Mutex<Option<String>> = Mutex::new(None);

/// Called by the page whenever the view changes.
#[wasm_bindgen]
pub fn set_scene(json: &str) {
    *INBOX.lock().unwrap() = Some(json.to_string());
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = window, js_name = gtmGraphPick)]
    fn js_pick(id: &str);
}
#[cfg(not(target_arch = "wasm32"))]
fn js_pick(id: &str) {
    info!("pick {id}");
}

fn one() -> f32 { 1.0 }

#[derive(Deserialize, Clone, Default)]
struct SNode {
    id: String,
    name: String,
    pos: [f32; 3],
    color: String,
    size: f32,
    #[serde(default)]
    label: bool,
    #[serde(default = "one")]
    opacity: f32,
    #[serde(default)]
    halo: bool,
    #[serde(default)]
    glow: f32,
}
#[derive(Deserialize, Clone)]
struct SLink { a: String, b: String, color: String }
#[derive(Deserialize, Clone)]
struct SPlane { center: [f32; 3], size: [f32; 2], color: String, label: String, #[serde(default = "one")] opacity: f32 }
#[derive(Deserialize, Clone)]
struct SRing { radius: f32, color: String }
#[derive(Deserialize, Clone)]
struct SSlice { a0: f32, a1: f32, radius: f32, color: String, label: String }
#[derive(Deserialize, Clone)]
struct SCallout { node: String, title: String, body: String, #[serde(default)] color: String }
#[derive(Deserialize, Clone)]
struct SCam { target: [f32; 3], dist: f32, #[serde(default = "pitch")] pitch: f32, #[serde(default)] key: String, #[serde(default = "yes")] orbit: bool }
fn pitch() -> f32 { 0.55 }
fn yes() -> bool { true }

#[derive(Deserialize, Clone, Default)]
struct Scene {
    #[serde(default)] nodes: Vec<SNode>,
    #[serde(default)] links: Vec<SLink>,
    #[serde(default)] planes: Vec<SPlane>,
    #[serde(default)] rings: Vec<SRing>,
    #[serde(default)] slices: Vec<SSlice>,
    #[serde(default)] beacons: Vec<String>,
    #[serde(default)] callout: Option<SCallout>,
    #[serde(default)] core: Option<String>,
    #[serde(default)] camera: Option<SCam>,
    #[serde(default)] agent: Option<(String, String)>, // (node id, colour)
}

#[derive(Resource, Default)]
struct Current { scene: Scene, ids: HashMap<String, Entity>, cam_key: String }

#[derive(Component)]
struct GNode { id: String, target: Vec3, scale: f32, alpha: f32, dying: bool }
#[derive(Component)]
struct Label { node: Entity }
#[derive(Component)]
struct PlaneMesh;
#[derive(Component)]
struct PlaneLabel { at: Vec3 }
#[derive(Component)]
struct CalloutUi;
#[derive(Component)]
struct CoreLabel;
#[derive(Component)]
struct Agent { target: Vec3 }

#[derive(Component)]
struct OrbitCam { target: Vec3, dist: f32, yaw: f32, pitch: f32, goal_target: Vec3, goal_dist: f32, goal_pitch: f32, idle: f32, auto: bool }

fn hex(s: &str) -> Color {
    Srgba::hex(s.trim_start_matches('#')).map(Color::from).unwrap_or(Color::WHITE)
}

/// Entry point used by the page: `start("#bevy-canvas")`.
#[wasm_bindgen]
pub fn start(canvas: &str) {
    App::new()
        .insert_resource(ClearColor(Color::srgb(0.012, 0.016, 0.04)))
        .add_plugins(
            DefaultPlugins
                .set(WindowPlugin {
                    primary_window: Some(Window {
                        canvas: Some(canvas.to_string()),
                        fit_canvas_to_parent: true,
                        prevent_default_event_handling: false,
                        ..default()
                    }),
                    ..default()
                })
                .set(AssetPlugin { meta_check: AssetMetaCheck::Never, ..default() }),
        )
        .init_resource::<Current>()
        .add_systems(Startup, setup)
        .add_systems(Update, (apply_scene, animate_nodes, draw_gizmos, orbit_camera, place_labels, pick, move_agent))
        .run();
}

fn setup(mut commands: Commands, mut meshes: ResMut<Assets<Mesh>>, mut mats: ResMut<Assets<StandardMaterial>>) {
    commands.spawn((
        Camera3d::default(),
        Camera { hdr: true, ..default() },
        Tonemapping::TonyMcMapface,
        Bloom { intensity: 0.22, ..Bloom::NATURAL },
        Transform::from_xyz(0.0, 300.0, 560.0).looking_at(Vec3::ZERO, Vec3::Y),
        OrbitCam { target: Vec3::ZERO, dist: 640.0, yaw: -0.2, pitch: 0.5, goal_target: Vec3::ZERO, goal_dist: 640.0, goal_pitch: 0.5, idle: 0.0, auto: true },
    ));
    commands.insert_resource(AmbientLight { color: Color::WHITE, brightness: 400.0, affects_lightmapped_meshes: true });
    commands.spawn((DirectionalLight { illuminance: 3000.0, ..default() }, Transform::from_xyz(200.0, 400.0, 300.0).looking_at(Vec3::ZERO, Vec3::Y)));
    // Organizer / keeper light.
    commands.spawn((
        Mesh3d(meshes.add(Sphere::new(3.0))),
        MeshMaterial3d(mats.add(StandardMaterial { base_color: Color::WHITE, emissive: LinearRgba::rgb(2.0, 6.0, 7.0), unlit: true, ..default() })),
        Transform::from_xyz(0.0, 200.0, 0.0),
        Visibility::Hidden,
        Agent { target: Vec3::new(0.0, 200.0, 0.0) },
    ));
    // Callout bubble (UI), positioned every frame over its node.
    commands
        .spawn((
            Node { position_type: PositionType::Absolute, max_width: Val::Px(280.0), padding: UiRect::axes(Val::Px(10.0), Val::Px(7.0)), flex_direction: FlexDirection::Column, border: UiRect::all(Val::Px(1.0)), ..default() },
            BackgroundColor(Color::srgba(0.04, 0.055, 0.09, 0.92)),
            BorderColor(hex("#ffd166")),
            BorderRadius::all(Val::Px(10.0)),
            Visibility::Hidden,
            CalloutUi,
        ))
        .with_children(|p| {
            p.spawn((Text::new(""), TextFont { font_size: 14.0, ..default() }, TextColor(hex("#ffd166"))));
            p.spawn((Text::new(""), TextFont { font_size: 12.5, ..default() }, TextColor(Color::srgba(1.0, 1.0, 1.0, 0.85))));
        });
    commands.spawn((Text::new(""), TextFont { font_size: 13.0, ..default() }, TextColor(Color::WHITE), BackgroundColor(Color::srgba(0.04, 0.05, 0.08, 0.85)), Node { position_type: PositionType::Absolute, padding: UiRect::axes(Val::Px(8.0), Val::Px(3.0)), ..default() }, Visibility::Hidden, CoreLabel));
}

#[allow(clippy::too_many_arguments)]
fn apply_scene(
    mut commands: Commands,
    mut cur: ResMut<Current>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut mats: ResMut<Assets<StandardMaterial>>,
    mut nodes: Query<(&mut GNode, &MeshMaterial3d<StandardMaterial>)>,
    old_planes: Query<Entity, Or<(With<PlaneMesh>, With<PlaneLabel>)>>,
    labels: Query<(Entity, &Label)>,
    mut cams: Query<&mut OrbitCam>,
    mut callout: Query<(&mut Visibility, &Children, &mut BorderColor), With<CalloutUi>>,
    mut texts: Query<&mut Text, Without<CoreLabel>>,
    mut core_label: Query<(&mut Text, &mut Visibility), (With<CoreLabel>, Without<CalloutUi>)>,
    mut agent: Query<(&mut Agent, &mut Visibility, &MeshMaterial3d<StandardMaterial>), (Without<CalloutUi>, Without<CoreLabel>)>,
) {
    let Some(json) = INBOX.lock().unwrap().take() else { return };
    let scene: Scene = match serde_json::from_str(&json) { Ok(s) => s, Err(e) => { warn!("bad scene: {e}"); return; } };
    let sphere = meshes.add(Sphere::new(1.0).mesh().ico(3).unwrap());

    // Nodes: update targets of nodes we already have (morph), spawn new ones, retire the rest.
    let mut keep: HashMap<String, Entity> = HashMap::new();
    for n in &scene.nodes {
        let col = hex(&n.color);
        let target = Vec3::from(n.pos);
        if let Some(&e) = cur.ids.get(&n.id) {
            if let Ok((mut g, mat)) = nodes.get_mut(e) {
                g.target = target; g.scale = n.size; g.alpha = n.opacity; g.dying = false;
                if let Some(m) = mats.get_mut(&mat.0) {
                    m.base_color = col.with_alpha(n.opacity);
                    m.emissive = col.to_linear() * (0.35 + n.glow) * n.opacity;
                }
                keep.insert(n.id.clone(), e);
                continue;
            }
        }
        let e = commands
            .spawn((
                Mesh3d(sphere.clone()),
                MeshMaterial3d(mats.add(StandardMaterial { base_color: col.with_alpha(n.opacity), emissive: col.to_linear() * (0.35 + n.glow), alpha_mode: AlphaMode::Blend, perceptual_roughness: 0.4, ..default() })),
                Transform::from_translation(target).with_scale(Vec3::splat(0.01)),
                GNode { id: n.id.clone(), target, scale: n.size, alpha: n.opacity, dying: false },
            ))
            .id();
        commands.spawn((Text::new(n.name.clone()), TextFont { font_size: 13.0, ..default() }, TextColor(Color::srgb(0.95, 0.96, 0.98)), BackgroundColor(Color::srgba(0.02, 0.03, 0.06, 0.7)), Node { position_type: PositionType::Absolute, padding: UiRect::axes(Val::Px(5.0), Val::Px(1.0)), ..default() }, BorderRadius::all(Val::Px(5.0)), Visibility::Hidden, Label { node: e }));
        keep.insert(n.id.clone(), e);
    }
    for (id, e) in cur.ids.iter() {
        if !keep.contains_key(id) {
            if let Ok((mut g, _)) = nodes.get_mut(*e) { g.dying = true; g.scale = 0.0; }
        }
    }
    // Labels of retired nodes go with them.
    let live: std::collections::HashSet<Entity> = keep.values().copied().collect();
    for (le, l) in &labels { if !live.contains(&l.node) && !cur.ids.values().any(|x| *x == l.node) { commands.entity(le).despawn(); } }

    // Planes are cheap: rebuild.
    for e in &old_planes { commands.entity(e).despawn(); }
    for p in &scene.planes {
        let col = hex(&p.color);
        commands.spawn((
            Mesh3d(meshes.add(Plane3d::default().mesh().size(p.size[0], p.size[1]))),
            MeshMaterial3d(mats.add(StandardMaterial { base_color: col.with_alpha(0.06 * p.opacity), unlit: true, alpha_mode: AlphaMode::Blend, double_sided: true, cull_mode: None, ..default() })),
            Transform::from_translation(Vec3::from(p.center) - Vec3::Y),
            PlaneMesh,
        ));
        let at = Vec3::from(p.center) + Vec3::new(-p.size[0] / 2.0, 2.0, p.size[1] / 2.0);
        commands.spawn((Text::new(p.label.to_uppercase()), TextFont { font_size: 13.0, ..default() }, TextColor(col.with_alpha(0.4 + 0.6 * p.opacity)), Node { position_type: PositionType::Absolute, ..default() }, Visibility::Hidden, PlaneLabel { at }));
    }

    // Camera goal (only when the key changes, so the user's own orbit is kept).
    if let Some(c) = &scene.camera {
        if c.key != cur.cam_key {
            if let Ok(mut oc) = cams.single_mut() {
                oc.goal_target = Vec3::from(c.target); oc.goal_dist = c.dist; oc.goal_pitch = c.pitch; oc.auto = c.orbit; oc.idle = 0.0;
            }
            cur.cam_key = c.key.clone();
        }
    }
    // Callout.
    if let Ok((mut vis, children, mut border)) = callout.single_mut() {
        if let Some(c) = &scene.callout {
            *vis = Visibility::Inherited;
            border.0 = hex(if c.color.is_empty() { "#ffd166" } else { &c.color });
            if let Ok(mut t) = texts.get_mut(children[0]) { t.0 = c.title.clone(); }
            if let Ok(mut t) = texts.get_mut(children[1]) { t.0 = c.body.clone(); }
        } else { *vis = Visibility::Hidden; }
    }
    if let Ok((mut t, mut v)) = core_label.single_mut() {
        if let Some(q) = &scene.core { t.0 = format!("\"{q}\""); *v = Visibility::Inherited; } else { *v = Visibility::Hidden; }
    }
    if let Ok((mut a, mut v, mat)) = agent.single_mut() {
        if let Some((id, col)) = &scene.agent {
            if let Some(n) = scene.nodes.iter().find(|n| &n.id == id) { a.target = Vec3::from(n.pos) + Vec3::Y * 14.0; *v = Visibility::Inherited; }
            if let Some(m) = mats.get_mut(&mat.0) { m.emissive = hex(col).to_linear() * 6.0; }
        } else { *v = Visibility::Hidden; }
    }
    cur.ids = cur.ids.drain().filter(|(id, _)| keep.contains_key(id)).collect::<HashMap<_, _>>();
    for (k, v) in keep { cur.ids.insert(k, v); }
    cur.scene = scene;
}

/// Morph: every node eases to its new position and size; retired nodes shrink away.
fn animate_nodes(mut commands: Commands, time: Res<Time>, mut q: Query<(Entity, &GNode, &mut Transform)>, labels: Query<(Entity, &Label)>, mut cur: ResMut<Current>) {
    let k = 1.0 - (-time.delta_secs() * 4.0).exp();
    for (e, g, mut t) in &mut q {
        t.translation = t.translation.lerp(g.target, k);
        let s = t.scale.x + (g.scale - t.scale.x) * k;
        t.scale = Vec3::splat(s.max(0.0));
        if g.dying && s < 0.05 {
            commands.entity(e).despawn();
            for (le, l) in &labels { if l.node == e { commands.entity(le).despawn(); } }
            cur.ids.retain(|_, v| *v != e);
        }
    }
}

fn node_pos(cur: &Current, q: &Query<(Entity, &GNode, &mut Transform)>, id: &str) -> Option<Vec3> {
    cur.ids.get(id).and_then(|e| q.get(*e).ok()).map(|(_, _, t)| t.translation)
}

fn draw_gizmos(mut gizmos: Gizmos, cur: Res<Current>, q: Query<(Entity, &GNode, &mut Transform)>, time: Res<Time>) {
    let s = &cur.scene;
    let t = time.elapsed_secs();
    for l in &s.links {
        if let (Some(a), Some(b)) = (node_pos(&cur, &q, &l.a), node_pos(&cur, &q, &l.b)) { gizmos.line(a, b, hex(&l.color)); }
    }
    let flat = Quat::from_rotation_x(std::f32::consts::FRAC_PI_2);
    for p in &s.planes {
        gizmos.rect(Isometry3d::new(Vec3::from(p.center) - Vec3::Y, flat), Vec2::new(p.size[0], p.size[1]), hex(&p.color).with_alpha(0.25 + 0.6 * p.opacity));
    }
    for (i, r) in s.rings.iter().enumerate() {
        gizmos.circle(Isometry3d::new(Vec3::NEG_Y, flat), r.radius, hex(&r.color).with_alpha(0.35 - i as f32 * 0.06));
    }
    for sl in &s.slices {
        let col = hex(&sl.color);
        gizmos.line(Vec3::new(22.0 * sl.a0.cos(), -1.0, -22.0 * sl.a0.sin()), Vec3::new(sl.radius * sl.a0.cos(), -1.0, -sl.radius * sl.a0.sin()), Color::srgba(0.55, 0.6, 0.7, 0.4));
        gizmos.arc_3d(sl.a1 - sl.a0, sl.radius + 6.0, Isometry3d::new(Vec3::NEG_Y, Quat::from_rotation_y(sl.a0) * Quat::from_rotation_y(-std::f32::consts::FRAC_PI_2) ), col);
    }
    if s.core.is_some() {
        for i in 0..3 { gizmos.circle(Isometry3d::new(Vec3::ZERO, flat), 8.0 + i as f32 * 4.0 + (t * 2.0).sin(), Color::srgba(1.0, 0.97, 0.9, 0.6 - i as f32 * 0.18)); }
    }
    for b in &s.beacons {
        if let Some(p) = node_pos(&cur, &q, b) {
            gizmos.line(p, p + Vec3::Y * 200.0, Color::srgba(1.0, 0.82, 0.4, 0.5));
            for i in 0..3 { let k = ((t / 1.6) + i as f32 / 3.0).fract(); gizmos.circle(Isometry3d::new(p, flat), 9.0 + k * 30.0, Color::srgba(1.0, 0.82, 0.4, 0.85 * (1.0 - k))); }
        }
    }
    for n in &s.nodes {
        if n.halo { if let Some(p) = node_pos(&cur, &q, &n.id) { gizmos.circle(Isometry3d::new(p, flat), n.size * 1.8 * (1.0 + 0.15 * (t * 4.0).sin()), Color::srgb(1.0, 0.82, 0.4)); } }
    }
}

fn orbit_camera(mut q: Query<(&mut OrbitCam, &mut Transform)>, mut motion: EventReader<MouseMotion>, mut wheel: EventReader<MouseWheel>, buttons: Res<ButtonInput<MouseButton>>, time: Res<Time>) {
    let Ok((mut c, mut t)) = q.single_mut() else { return };
    let dt = time.delta_secs();
    let mut moved = false;
    if buttons.pressed(MouseButton::Left) || buttons.pressed(MouseButton::Right) {
        for m in motion.read() { c.yaw -= m.delta.x * 0.005; c.goal_pitch = (c.goal_pitch + m.delta.y * 0.004).clamp(0.05, 1.45); moved = true; }
    } else { motion.clear(); }
    for w in wheel.read() { c.goal_dist = (c.goal_dist * (1.0 - w.y.signum() * 0.08)).clamp(60.0, 2400.0); moved = true; }
    if moved { c.idle = 0.0; } else { c.idle += dt; }
    if c.auto && c.idle > 2.5 { c.yaw += dt * 0.06; }
    let k = 1.0 - (-dt * 2.5).exp();
    c.target = c.target.lerp(c.goal_target, k);
    c.dist += (c.goal_dist - c.dist) * k;
    c.pitch += (c.goal_pitch - c.pitch) * k;
    let off = Vec3::new(c.pitch.cos() * c.yaw.sin(), c.pitch.sin(), c.pitch.cos() * c.yaw.cos()) * c.dist;
    *t = Transform::from_translation(c.target + off).looking_at(c.target, Vec3::Y);
}

#[allow(clippy::type_complexity)]
fn place_labels(
    cams: Query<(&Camera, &GlobalTransform)>,
    nodes: Query<(&GNode, &GlobalTransform)>,
    cur: Res<Current>,
    mut labels: Query<(&Label, &mut Node, &mut Visibility), (Without<PlaneLabel>, Without<CalloutUi>, Without<CoreLabel>)>,
    mut planes: Query<(&PlaneLabel, &mut Node, &mut Visibility), (Without<Label>, Without<CalloutUi>, Without<CoreLabel>)>,
    mut callout: Query<(&mut Node, &Visibility), (With<CalloutUi>, Without<Label>, Without<PlaneLabel>, Without<CoreLabel>)>,
    mut core: Query<(&mut Node, &Visibility), (With<CoreLabel>, Without<Label>, Without<PlaneLabel>, Without<CalloutUi>)>,
) {
    let Ok((cam, ct)) = cams.single() else { return };
    let want: HashMap<&str, &SNode> = cur.scene.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    // Greedy label placement: most important first, skip any label that would overlap one already placed.
    let mut blocked: Vec<Rect> = Vec::new();
    if let Some(c) = cur.scene.callout.as_ref() {
        if let Some(Ok((g, gt))) = cur.ids.get(&c.node).map(|e| nodes.get(*e)) {
            if let Ok(p) = cam.world_to_viewport(ct, gt.translation() + Vec3::Y * g.scale) { blocked.push(Rect::new(p.x + 22.0, p.y - 70.0, p.x + 322.0, p.y - 18.0)); }
        }
    }
    let mut cand: Vec<(Entity, Vec2, f32, f32)> = Vec::new();
    for (l, _, _) in labels.iter() {
        let Ok((g, gt)) = nodes.get(l.node) else { continue };
        let Some(n) = want.get(g.id.as_str()) else { continue };
        if !n.label || g.dying { continue }
        if let Ok(p) = cam.world_to_viewport(ct, gt.translation() + Vec3::Y * (g.scale + 4.0)) {
            let w = 12.0 + 7.8 * n.name.chars().count() as f32;
            let prio = n.size + if n.halo { 100.0 } else { 0.0 } + n.glow * 10.0;
            cand.push((l.node, p, w, prio));
        }
    }
    cand.sort_by(|a, b| b.3.partial_cmp(&a.3).unwrap_or(std::cmp::Ordering::Equal));
    let mut placed: HashMap<Entity, Vec2> = HashMap::new();
    for (node_e, p, w, _) in cand {
        let r = Rect::new(p.x + 6.0, p.y - 18.0, p.x + 6.0 + w, p.y);
        if blocked.iter().any(|b| !b.intersect(r).is_empty()) { continue }
        blocked.push(r);
        placed.insert(node_e, p);
    }
    for (l, mut node, mut vis) in &mut labels {
        match placed.get(&l.node) {
            Some(p) => { node.left = Val::Px(p.x + 6.0); node.top = Val::Px(p.y - 18.0); *vis = Visibility::Inherited; }
            None => *vis = Visibility::Hidden,
        }
    }
    for (pl, mut node, mut vis) in &mut planes {
        if let Ok(p) = cam.world_to_viewport(ct, pl.at) { node.left = Val::Px(p.x + 4.0); node.top = Val::Px(p.y - 4.0); *vis = Visibility::Inherited; } else { *vis = Visibility::Hidden; }
    }
    if let (Ok((mut node, vis)), Some(c)) = (callout.single_mut(), cur.scene.callout.as_ref()) {
        if *vis != Visibility::Hidden {
            if let Some(e) = cur.ids.get(&c.node) {
                if let Ok((g, gt)) = nodes.get(*e) {
                    if let Ok(p) = cam.world_to_viewport(ct, gt.translation() + Vec3::Y * g.scale) { node.left = Val::Px(p.x + 22.0); node.top = Val::Px(p.y - 70.0); }
                }
            }
        }
    }
    if let Ok((mut node, _)) = core.single_mut() {
        if let Ok(p) = cam.world_to_viewport(ct, Vec3::Y * 40.0) { node.left = Val::Px(p.x - 80.0); node.top = Val::Px(p.y - 12.0); }
    }
}

/// Click (without drag) → nearest node under the cursor → tell the page.
fn pick(buttons: Res<ButtonInput<MouseButton>>, windows: Query<&Window>, cams: Query<(&Camera, &GlobalTransform)>, nodes: Query<(&GNode, &GlobalTransform)>, mut down: Local<Option<Vec2>>) {
    let Ok(win) = windows.single() else { return };
    let Some(cursor) = win.cursor_position() else { return };
    if buttons.just_pressed(MouseButton::Left) { *down = Some(cursor); }
    if !buttons.just_released(MouseButton::Left) { return; }
    let Some(d) = down.take() else { return };
    if d.distance(cursor) > 5.0 { return; }
    let Ok((cam, ct)) = cams.single() else { return };
    let Ok(ray) = cam.viewport_to_world(ct, cursor) else { return };
    let mut best: Option<(f32, &str)> = None;
    for (g, gt) in &nodes {
        if g.dying || g.alpha < 0.1 { continue; }
        let c = gt.translation();
        let r = g.scale.max(3.0) * 1.3;
        let oc = ray.origin - c;
        let b = oc.dot(*ray.direction);
        let disc = b * b - (oc.length_squared() - r * r);
        if disc < 0.0 { continue; }
        let tt = -b - disc.sqrt();
        if tt > 0.0 && best.map(|(bt, _)| tt < bt).unwrap_or(true) { best = Some((tt, g.id.as_str())); }
    }
    js_pick(best.map(|(_, id)| id).unwrap_or(""));
}

fn move_agent(time: Res<Time>, mut q: Query<(&Agent, &mut Transform)>) {
    let k = 1.0 - (-time.delta_secs() * 2.0).exp();
    for (a, mut t) in &mut q { t.translation = t.translation.lerp(a.target, k); t.scale = Vec3::splat(1.0 + 0.25 * (time.elapsed_secs() * 6.0).sin()); }
}
