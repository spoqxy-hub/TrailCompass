"""Prepare compact TrailCompass topo packs from AWS Open Data / OSM extracts.
Requires numpy, pillow, scipy, shapely, requests and contourpy.
"""
import math, sys, os, concurrent.futures as fut, requests, json
from pathlib import Path
from io import BytesIO
import xml.etree.ElementTree as ET
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter, zoom, map_coordinates
import shapely.geometry as geom
import shapely.ops
import contourpy

cache=Path('/tmp/terrain'); cache.mkdir(exist_ok=True)
def fetch(url,name):
 p=cache/name
 if p.exists():return p.read_bytes()
 a=requests.get(url,timeout=45,headers={'User-Agent':'TrailCompass/0.1 (offline mountain terrain map)'})
 if a.status_code!=200:print(url, a.status_code)
 a.raise_for_status();p.write_bytes(a.content);return a.content

def xy(lon,lat,z=0):
 return (lon+180)/360*2**z, (1-math.asinh(math.tan(lat*math.pi/180))/math.pi)/2*2**z

def ll(x,y,z=0):
 return x/2**z*360-180, math.atan(math.sinh(math.pi*(1-2*y/2**z)))*180/math.pi

def tile(t):
 z,x,y=t; raw=fetch(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',f'{z}-{x}-{y}.png')
 a=np.asarray(Image.open(BytesIO(raw)),np.float32);return (a[:,:,0]*256+a[:,:,1]+a[:,:,2]/256-32768)

areas={
 'sahale':(-121.056,48.479,13), 'rainier':(-121.729,46.81,13), 'baker':(-121.821,48.761,13), 'shuksan':(-121.65,48.844,13), 'enchantment':(-120.83,47.485,13), 'maple':(-120.775,48.506,13),'tallac':(-120.11,38.9,13),'pyramid':(-120.16,38.852,13),'sawtooth':(-114.99,44.078,13),'helens':(-122.18,46.16,13),'garibaldi':(-123.02,49.949,13),'baldy':(-117.645,34.271,13)
}
class Region:
 def __init__(self,name,xlen=9000,ylen=7000,z=None,skip_osm=False):
  self.name=name;lon,lat,dz=areas[name];z=z or dz;self.z=z
  self.metres=40075016.6856*math.cos(lat*math.pi/180)/2**z
  cx,cy=xy(lon,lat,z);self.x=cx-xlen/2/self.metres;self.y=cy-ylen/2/self.metres
  self.w=xlen/self.metres;self.h=ylen/self.metres
  minx,miny,maxx,maxy=math.floor(self.x),math.floor(self.y),math.ceil(self.x+self.w),math.ceil(self.y+self.h)
  with fut.ThreadPoolExecutor(4) as ex:
   d=list(ex.map(tile,[(z,x,y) for y in range(miny,maxy) for x in range(minx,maxx)]))
  self.data=np.vstack([np.hstack(d[i:i+maxx-minx]) for i in range(0,len(d),maxx-minx)])
  self.x0=minx;self.y0=miny
  sw=ll(self.x,self.y+self.h,z);ne=ll(self.x+self.w,self.y,z)
  self.bbox=(*sw,*ne);self.features=[];self.points=[]
  if not skip_osm:self.osm()
 def osm(self):
  param=','.join(['%.5f'%a for a in self.bbox]);print(self.name,param)
  xml=fetch('https://api.openstreetmap.org/api/0.6/map?bbox='+param,param+'.xml')
  root=ET.fromstring(xml);nodes={};ways={}
  for n in root:
   tags={t.get('k'):t.get('v') for t in n.iter('tag')}
   if n.tag=='node':
    x,y=xy(float(n.get('lon')),float(n.get('lat')),self.z);nodes[n.get('id')]=((x-self.x)/self.w,(y-self.y)/self.h)
    if tags.get('name'):self.points.append((nodes[n.get('id')],tags))
   if n.tag=='way':
    coords=[nodes[a.get('ref')] for a in n.iter('nd') if a.get('ref') in nodes]
    if len(coords)>1:
     ways[n.get('id')]=coords
     self.features.append((coords,tags))
   if n.tag=='relation' and tags.get('natural')=='water':
    linework=[geom.LineString(ways[m.get('ref')]) for m in n.iter('member') if m.get('role')=='outer' and m.get('ref') in ways]
    for polygon in shapely.ops.polygonize(linework):self.features.append((list(polygon.exterior.coords),tags))
 def read(self,w):
  h=round(w*self.h/self.w)
  cy,cx=np.meshgrid((np.arange(h)+0.5)/h*self.h,(np.arange(w)+0.5)/w*self.w,indexing='ij')
  return map_coordinates(self.data,((self.y-self.y0+cy)*256-.5,(self.x-self.x0+cx)*256-.5),order=3,mode='nearest')
 def test(self):
  w=1400;e=self.read(w);h=e.shape[0];r=self.w*self.metres/w
  fy,fx=np.gradient(gaussian_filter(e,1.5)/r)
  l=(fx*.68+fy*.68+0.9)/(1+fx**2+fy**2)**.5
  I=210+(l-.82)*65
  a=np.dstack([I,I,I]);a[e<1540]*=[.81,.97,.86];a[((e%40)<4.)]*=.8
  img=Image.fromarray(a.clip(0,255).astype('uint8'));d=ImageDraw.Draw(img);font=ImageFont.truetype('DejaVuSans-Bold.ttf',14)
  for coords,t in self.features:
   line=[(x*w,y*h) for x,y in coords]
   if t.get('waterway'): d.line(line,'#499fc5',2)
   if t.get('natural')=='water':d.polygon(line,'#64caff')
   if t.get('highway'): d.line(line,'#ba3a1c',3)
  for (x,y),t in self.points:
   if t.get('natural') or t.get('tourism') or t.get('highway'):d.text((x*w,y*h),'▲ '+t['name'],font=font,fill='#1d3341',stroke_width=2,stroke_fill='#ffffff')
  for y in range(0,h,100):
   for x in range(0,w,100):d.text((x,y),f'{x} {y}',fill='#456')
  img.save(cache/(self.name+'.jpg'),quality=90)
if __name__=='__main__':
 for name in sys.argv[1:]:Region(name,z=12).test()
