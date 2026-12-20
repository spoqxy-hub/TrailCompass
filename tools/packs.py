"""Build data packs: Web Mercator hillshade, elevation and clipped vector overlays."""
from terrain import *
from scipy.ndimage import maximum_filter, minimum_filter, distance_transform_edt
from scipy.interpolate import splprep, splev

# Map units are 1/1400th of pack width. Vectors use quarter units.
W,H=1400,1400*7/9

def clamp(v):return np.clip(v,0,1)
def palette(a,b,t):
 t=t.astype('f')[:,:,None]
 return (1-t)*np.float32(a)+t*np.float32(b)

def paint(region,scale=3):
 w=W*scale;h=round(H*scale);e=region.read(w);r=region.metres*region.w/w
 rng=np.random.default_rng(4)
 def noise(s):
  a=rng.standard_normal((math.ceil(h/s)+1,math.ceil(w/s)+1),dtype='f')
  return zoom(a,(h/a.shape[0],w/a.shape[1]),order=1)
 def shape(data):
  y,x=np.gradient(data/r)
  slope=np.hypot(y,x)
  n=1/np.sqrt(1+slope**2)
  dot=(x*.83+y*.61+.86)*n
  return dot, slope
 d,sl=shape(gaussian_filter(e,1.1));dm,slm=shape(gaussian_filter(e,3*scale));db,_=shape(gaussian_filter(e,9*scale))
 shade=.52*d+.29*dm+.19*db
 rough=clamp((sl-.37)*1.5)
 shade+=((e-gaussian_filter(e,scale*3))*.026).clip(-.22,.22)
 field=noise(3)*.65+noise(9)*.47+noise(20)*.32+noise(46)*.26+noise(113)*.55
 shade+=(rough*.02+.005)*(noise(2)+noise(4)*.75)
 # cool, high contrast shaded relief with bright snow ridges
 light=clamp((shade-.79)/.47)
 shadow=clamp((.95-shade)/1.58)**.88
 base=palette([236,239,240],[121,145,166],shadow)
 base=palette(base,[255,255,252],light)
 alt={'sahale':1730,'enchantment':1920,'maple':1870,'pyramid':2680}.get(region.name,1650)
 treeline=alt-e-slm*168-np.maximum(sl-1,0)*450+field*79+noise(1.6)*14
 flicker=.6*noise(1)+.4*noise(2.6)
 mask=clamp(.44+treeline/160)*.28+clamp(.6+treeline/40)*.68
 forest=palette([191,218,195],[103,152,141],clamp((1.3-shade)/1.75+field*.07))
 forest+=((noise(1)*4+noise(2)*4+noise(5)*4))[:,:,None]
 forest=palette(forest,[220,234,210],light*.5)
 base=palette(base,forest,mask)
 base+=np.float32(flicker*2.9)[:,:,None]
 water=Image.new('L',(w,h));wg=ImageDraw.Draw(water)
 def linecoords(line):return [(x*w,y*h) for x,y in line]
 for c,t in region.features:
  if t.get('natural')=='water':wg.polygon(linecoords(c),255)
  if t.get('waterway') in ['river','stream']:
   b=t['waterway']=='river';wg.line(linecoords(c),244 if b else 180,round(scale*(2.25 if b else 1.06)),joint='curve')
 a=np.asarray(water).astype('f')
 m=gaussian_filter(a,scale*.25)/255
 watercolor=palette([105,184,223],[77,158,211],clamp(gaussian_filter(a,scale*2)/215+field*.03))
 base=palette(base,watercolor,m)
 image=Image.fromarray(np.uint8(base.clip(0,255)))
 del base,light,shadow,sl,dm,db,slm,shade,mask,forest,field,flicker,treeline,watercolor,a,m,water,rough,d,e
 return image

def quantize(line):return [round(c*4) for p in line for c in p]
def vectors(reg):
 data={'contours':[],'trails':[],'roads':[],'numbers':[],'labels':[]}
 z=reg.read(1400);h=z.shape[0]
 grid=contourpy.contour_generator(z=gaussian_filter(z,1.6))
 labels=[]
 for elevation in range(0,4700,40):
  heavy=elevation%200==0
  for path in grid.lines(elevation):
   if len(path)<12:continue
   line=geom.LineString(path).simplify(.46,preserve_topology=False)
   data['contours'].append([elevation,*quantize(line.coords)])
   if heavy and line.length>92:
    rn=np.random.default_rng(elevation+len(path))
    for i in range(0,int(line.length-60),235):
     mid=i+rn.integers(30,49);x,y=line.interpolate(mid).coords[0]
     if any(abs(x-lx)<96 and abs(y-ly)<83 for lx,ly in labels):continue
     p,q=line.interpolate(mid-11),line.interpolate(mid+11)
     if p.distance(q)<21.1:continue
     deg=round(math.degrees(math.atan2(q.y-p.y,q.x-p.x)))
     if deg>90:deg-=180
     if deg<-90:deg+=180
     labels.append((x,y));data['numbers'].append([round(x),round(y),deg,elevation])
 rect=geom.box(0,0,W,H)
 for coords,t in reg.features:
  kind=t.get('highway')
  if not kind:continue
  path=geom.LineString([(x*W,y*H) for x,y in coords]).intersection(rect)
  for sub in (path.geoms if hasattr(path,'geoms') else [path]):
   if sub.length>3:data['trails' if kind in ['path','footway','track'] else 'roads'].append(quantize(sub.simplify(.42).coords))
 for (x,y),t in reg.points:
  if 0<x<1 and 0<y<1 and t.get('natural') in ['peak','saddle']:
   data['labels'].append([round(x*W),round(y*H),t['name'],t.get('ele') or '',t['natural']])
 return data

def preview(im,v,p):
 img=im.convert('RGBA');shade=Image.new('RGBA',im.size);ctx=ImageDraw.Draw(shade);s=im.width/W
 def points(a):return [(x*s/4,y*s/4) for x,y in zip(a[::2],a[1::2])]
 for z,*line in v['contours']:
  bold=z%200==0
  ctx.line(points(line),(123,103,82,120 if bold else 72),width=3 if bold else 2,joint='curve')
 for a in v['trails']:ctx.line(points(a),(142,92,71,175),width=4)
 img=Image.alpha_composite(img,shade).convert('RGB').resize((1680,round(H*1.2)),Image.Resampling.LANCZOS)
 ctx=ImageDraw.Draw(img)
 for y in range(0,1100,100):
  for x in range(0,W,100):ctx.text((x*1.2,y*1.2),f'{x} {y}',fill='#456')
 img.save(p,quality=95)

def build(name):
 reg=Region(name,z=14);output=Path('public/topo')/name;output.mkdir(parents=True,exist_ok=True)
 img=paint(reg);img.save(output/'relief.webp',quality=88,method=5)
 data=vectors(reg)
 data['bounds']=reg.bbox
 (output/'features.json').write_text(json.dumps(data,separators=(',',':')))
 elev=reg.read(700);elev.round().astype('<i2').tofile(output/'terrain.bin')
 preview(img,data,Path('.scratch')/(name+'-topo.jpg'))
 print(data['labels'],head(reg))
def head(reg):
 e=reg.read(1400)
 return [int(e[y,x]) for x,y in [(410,680),(470,645),(540,655),(580,632),(608,594),(660,610),(691,557),(700,525),(730,490),(780,446),(860,370),(900,330)]]
if __name__=='__main__':
 Path('.scratch').mkdir(exist_ok=True)
 for name in sys.argv[1:]:build(name)
