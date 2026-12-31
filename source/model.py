"""Run blender --background --factory-startup --python source/model.py"""
import bpy, math, pathlib
from math import sin,cos,pi
root=pathlib.Path(__file__).resolve().parents[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
def mesh(name,verts,faces):
    m=bpy.data.meshes.new(name)
    m.from_pydata([(x,-z,y) for x,y,z in verts],[],faces)
    m.update()
    o=bpy.data.objects.new(name,m)
    bpy.context.collection.objects.link(o)
    for p in m.polygons:p.use_smooth=True
    return o
v=[]; f=[]
for line in open(root/'source/base.obj'):
    if line.startswith('v '): v.append(tuple(map(float,line.split()[1:])))
    if line.startswith('g ') and line.strip()!='g body':break
    if line.startswith('f '):
        ids=[int(x.split('/')[0])-1 for x in line.split()[1:]]
        if min(v[i][1] for i in ids)>5.98:f.append(ids)
ids=sorted(set(i for face in f for i in face))
index={i:j for j,i in enumerate(ids)}
mesh('Face',[(x*.101,(y-6)*.102,(.58-z)*.102) for x,y,z in (v[i] for i in ids)],[[index[i] for i in face] for face in f])
# Garment panels in metres. Cross sections describe width, depth and offset.
def shell(name,rows,fold=.0,power=.87):
    n=56; verts=[]; faces=[]
    def shape(x):return math.copysign(abs(x)**power,x)
    for k in range(len(rows)-1):
        a,b=rows[k:k+2]
        steps=max(2,int((b[0]-a[0])*105))
        for j in range(steps+(k==len(rows)-2)):
            y,w,d,z=[u+(v-u)*j/steps for u,v in zip(a,b)]
            for i in range(n):
                t=i*2*pi/n
                h=sin(87*y+3*sin(2*t+10*y)+.8*sin(5*t))
                r=1+fold*(.5*sin(9*t+8*y)+.24*sin(19*t-5*y)+h*.6-.65*max(0,h)**5+.35*sin(135*y+4*sin(3*t)))
                verts.append((w*shape(cos(t))*r,y,z+d*shape(sin(t))*r))
    for j in range(len(verts)//n-1):
        for i in range(n):
            l=j*n+i;r=j*n+(i+1)%n
            faces.append((l,l+n,r+n,r))
    faces.extend([tuple(range(n)),tuple(reversed(range(len(verts)-n,len(verts))))])
    mesh(name,verts,faces)
shell('Jacket',[(-.10,.164,.13,.01),(-.082,.18,.139,.01),(-.05,.17,.13,0),(.05,.175,.136,0),(.13,.156,.118,0),(.27,.178,.133,-.005),(.39,.204,.137,-.006),(.47,.214,.12,0),(.51,.189,.11,0),(.56,.104,.085,0),(.61,.096,.086,0)],.034)
shell('Collar',[(.488,.112,.105,.004),(.55,.13,.116,.018),(.59,.118,.10,0),(.625,.103,.098,-.008),(.637,.091,.092,-.008)],.043)
shell('Pants',[(0,.062,.068,0),(.05,.076,.077,.003),(.14,.08,.087,0),(.31,.094,.106,0),(.39,.096,.109,.009),(.445,.076,.087,.015),(.47,.051,.056,0)],.038)
shell('Calf',[(0,.059,.069,0),(.042,.066,.071,0),(.11,.065,.067,0),(.19,.069,.078,.01),(.32,.058,.065,0),(.385,.071,.074,0),(.434,.06,.062,0)],.052)
shell('Sleeve',[(-.032,.04,.05,0),(.006,.068,.07,0),(.07,.066,.073,0),(.215,.082,.087,0),(.284,.083,.086,0),(.337,.064,.071,0),(.367,.026,.036,0)],.048)
shell('Cuff',[(0,.046,.048,0),(.04,.052,.054,0),(.16,.063,.068,0),(.23,.067,.071,0),(.282,.058,.063,0),(.31,.042,.053,0)],.055)
shell('Pack',[(0,.103,.069,0),(.033,.146,.094,0),(.115,.161,.11,0),(.24,.147,.113,0),(.418,.153,.102,0),(.51,.134,.09,-.01),(.553,.079,.063,-.01)],.019,.64)
shell('Beanie',[(.148,.088,.106,.002),(.174,.089,.111,.002),(.207,.084,.106,.003),(.244,.063,.087,.008),(.267,.028,.052,.012),(.27,.009,.02,.012)],.018)
bpy.ops.export_scene.gltf(filepath=str(root/'assets/tourer.glb'),export_format='GLB',export_yup=True)
