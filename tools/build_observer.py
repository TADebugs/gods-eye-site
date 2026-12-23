import bpy, math, random
from mathutils import Vector
random.seed(51)
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)
def mat(name,color,metal=.0,rough=.5,emission=None):
 m=bpy.data.materials.new(name);m.diffuse_color=(*color,1);m.use_nodes=True;p=m.node_tree.nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=(*color,1);p.inputs['Metallic'].default_value=metal;p.inputs['Roughness'].default_value=rough
 if emission:p.inputs['Emission Color'].default_value=(*color,1);p.inputs['Emission Strength'].default_value=emission
 return m
iron=mat('Obsidian / machined alloy',(.025,.035,.031),.83,.28);edges=mat('Antique brass',(.26,.22,.12),.78,.3);stone=mat('Dark ceramic',(.085,.115,.095),.55,.35);glow=mat('Phosphor',(.48,.83,.12),.4,.25,2);black=mat('Pupil glass',(.003,.007,.005),.7,.08)
def assign(obj,m):obj.data.materials.append(m);return obj
def torus(name,major,minor,z,material):
 bpy.ops.mesh.primitive_torus_add(major_segments=96,minor_segments=12,major_radius=major,minor_radius=minor,location=(0,0,z));o=bpy.context.object;o.name=name;assign(o,material);return o
def cylinder(name,r,depth,z,material,vertices=96):
 bpy.ops.mesh.primitive_cylinder_add(vertices=vertices,radius=r,depth=depth,location=(0,0,z));o=bpy.context.object;o.name=name;assign(o,material);be=o.modifiers.new('Machined bevel','BEVEL');be.width=.035;be.segments=3;o.modifiers.new('Weighted normals','WEIGHTED_NORMAL');return o
# circular housing, camera looks from +Z
cylinder('Outer housing',3.15,.34,0,iron);cylinder('Bezel face',2.93,.2,.21,stone);cylinder('Iris seat',2.13,.13,.38,iron);cylinder('Recess',1.85,.15,.49,black)
for r,w,z,m in [(3.14,.05,.2,edges),(2.84,.035,.36,edges),(2.57,.018,.38,glow),(2.25,.045,.4,edges),(1.98,.022,.57,glow),(1.53,.032,.59,edges),(1.15,.027,.62,glow),(.7,.035,.67,edges)]:torus('Calibrated ring',r,w,z,m)
# iris blades: radial tapered metal vanes
def blade(i):
 a=2*math.pi*i/24; ai=2*math.pi*(i+.55)/24; pts=[(1.02*math.cos(a),1.02*math.sin(a),.66),(1.7*math.cos(a-.055),1.7*math.sin(a-.055),.63),(1.9*math.cos(ai),1.9*math.sin(ai),.59),(1.1*math.cos(ai+.03),1.1*math.sin(ai+.03),.65)]; mesh=bpy.data.meshes.new('Iris vane mesh');mesh.from_pydata(pts,[],[(0,1,2,3)]);mesh.update();o=bpy.data.objects.new('Aperture vane %02d'%i,mesh);bpy.context.collection.objects.link(o);assign(o,edges if i%4==0 else stone);mod=o.modifiers.new('Thickness','SOLIDIFY');mod.thickness=.025
for i in range(24):blade(i)
cylinder('Optic core',.63,.24,.68,black);torus('Core rim',.62,.025,.82,glow)
# calibrated radial teeth + etched slots
for i in range(72):
 a=2*math.pi*i/72;r=2.70;bpy.ops.mesh.primitive_cube_add(size=1,location=(r*math.cos(a),r*math.sin(a),.37));o=bpy.context.object;o.name='Calibration %02d'%i;o.scale=(.14 if i%6==0 else .075,.025,.015);o.rotation_euler[2]=a;assign(o,glow if i%6==0 else edges)
for i in range(12):
 a=2*math.pi*i/12;r=3.02;bpy.ops.mesh.primitive_uv_sphere_add(segments=12,ring_count=8,radius=.055,location=(r*math.cos(a),r*math.sin(a),.27));assign(bpy.context.object,edges)
# presentation camera and lights are not exported
bpy.ops.object.camera_add(location=(0,-.8,12));cam=bpy.context.object;cam.rotation_euler=(Vector((0,0,.35))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.type='ORTHO';cam.data.ortho_scale=8;bpy.context.scene.camera=cam
def area(loc,power,color,size):
 bpy.ops.object.light_add(type='AREA',location=loc);o=bpy.context.object;o.data.energy=power;o.data.color=color;o.data.shape='DISK';o.data.size=size;o.rotation_euler=(Vector((0,0,0))-o.location).to_track_quat('-Z','Y').to_euler()
area((3,3,6),650,(.74,1,.55),5);area((-4,-2,5),450,(.9,.55,.25),4)
s=bpy.context.scene;s.render.engine='CYCLES';s.cycles.device='CPU';s.cycles.samples=24;s.world.color=(.012,.018,.012);s.render.resolution_x=900;s.render.resolution_y=900;s.render.resolution_percentage=100;s.render.image_settings.file_format='PNG';s.render.film_transparent=False
bpy.ops.wm.save_as_mainfile(filepath='/Users/tanmaydesai/Documents/Codex/2026-10-28/clone-this-repo-onto-my-local/gods-eye-prototype/observer.blend')
# export only mesh geometry
bpy.ops.object.select_all(action='DESELECT')
for o in bpy.context.scene.objects:
 if o.type=='MESH':o.select_set(True)
bpy.ops.export_scene.gltf(filepath='/Users/tanmaydesai/Documents/Codex/2026-10-28/clone-this-repo-onto-my-local/gods-eye-prototype/public/assets/observer.glb',export_format='GLB',use_selection=True,export_apply=True)
s.render.filepath='/Users/tanmaydesai/Documents/Codex/2026-10-28/clone-this-repo-onto-my-local/gods-eye-prototype/observer-preview.png';bpy.ops.render.render(write_still=True)
