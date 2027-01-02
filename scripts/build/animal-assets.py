"""Prepare the six local rigged models and the revolver for the Three renderer.

Input is the private, pre-rigged art directory (not part of the public repo).
Usage: python scripts/build/animal-assets.py path/to/art    # requires numpy
"""
from pathlib import Path
import json
import shutil
import struct
import sys
import numpy as np

source = Path(sys.argv[1])
out = Path(__file__).resolve().parents[2] / 'public' / 'assets' / 'animals'
out.mkdir(parents=True, exist_ok=True)
maps = json.loads((source / 'surfaces.json').read_text())
rings = 32

def shape_throat(nodes, inverse_bind, verts, normals, tex, cache):
    # All six seam loops are slanted and offset from the pivot used for yaw.
    # Fit the actual cut plane in bind space. Keep both skin joins untouched.
    cuts = [k for k, band in cache if band == 1]
    if not cuts:
        return
    section = np.array([verts[cache[k,1]] for k in cuts], dtype=float)
    center = (section.max(0) + section.min(0)) * .5
    local = section - center
    x, y, z = local.T
    tilt = np.arctan2(-y @ z, z @ z)
    forward = np.array([0., -np.sin(tilt), np.cos(tilt)])
    depth = local @ forward
    width = np.ptp(x) / 2
    height = np.ptp(depth) / 2
    offset = np.append(center, 1.) @ np.array(inverse_bind).reshape(4,4)
    nodes[2].setdefault('extras', {})['collar'] = dict(
        offset=offset[:3].tolist(), tilt=float(tilt), radius=float((width+height)*.5))

    # On the long part use normals of the neck rather than the underside of
    # the jaw. Sample a small area of the original hide instead of one texel
    # stretched down the entire length. UV island splits stay independent.
    radial = np.outer(x / width**2, [1., 0., 0.]) + np.outer(depth / height**2, forward)
    radial /= np.maximum(np.linalg.norm(radial, axis=1, keepdims=True), 1e-6)
    for r in range(1, rings):
        u = r / rings
        mix = min(1., 6*min(u,1-u))
        mix = mix*mix*(3-2*mix)
        for i,k in enumerate(cuts):
            a = cache[k,r]
            n = normals[a]*(1-mix) + mix*radial[i]
            normals[a] = n / max(1e-6, np.linalg.norm(n))
            tex[a] = tex[a] + mix * .002 * np.array([np.sin(u*17 + depth[i]*9),
                                                        np.cos(u*24 + x[i]*10)])


def convert(name, dest):
    data = (source / (name + '.glb')).read_bytes()
    length = struct.unpack_from('<I', data, 12)[0]
    gltf = json.loads(data[20:20+length])
    buf = bytearray(data[28+length:])
    nodes = gltf['nodes']
    def read(i):
        a = gltf['accessors'][i]
        b = gltf['bufferViews'][a['bufferView']]
        dtype = {5126:'f', 5125:'I', 5123:'H'}[a['componentType']]
        return np.frombuffer(buf[b['byteOffset']:b['byteOffset']+b['byteLength']], dtype=dtype).reshape((a['count'], -1))
    def append(blob):
        gltf['bufferViews'].append(dict(buffer=0, byteOffset=len(buf), byteLength=len(blob)))
        buf.extend(blob)
        buf.extend(bytes(-len(buf) % 4))
        return len(gltf['bufferViews']) - 1
    def array(items, kind, dtype='f'):
        arr = np.asarray(items, dtype=dtype)
        acc = dict(type=kind, bufferView=append(arr.tobytes()), count=len(arr),
                   componentType={'f':5126,'H':5123,'I':5125}[dtype])
        if kind == 'VEC3':
            acc.update(min=arr.min(0).tolist(), max=arr.max(0).tolist())
        gltf['accessors'].append(acc)
        return len(gltf['accessors']) - 1

    if name != 'Verdict':
        skin = gltf['skins'][0]
        ibm = read(skin['inverseBindMatrices']).tolist()
        assert [n['name'] for n in nodes[:4]] == ['Root','Torso','Neck','Face']
        first = len(skin['joints'])
        # Use the original weighted head/torso seam. This keeps chains, necklaces,
        # sleeves and hands attached to their original bones even on long reaches.
        for mesh in gltf['meshes']:
            p = mesh['primitives'][0]
            a = p['attributes']
            v, norm, uv, j, w = [read(a[k]) for k in ['POSITION','NORMAL','TEXCOORD_0','JOINTS_0','WEIGHTS_0']]
            head = (j == 2) | (j == 3) | (j >= 10)
            d = (head*w).sum(-1) - .49
            if d.max() <= 0:
                # Secondary neck weights on vests, collars and necklaces made
                # them stretch along with the face even without a cut edge.
                if (head & (w > 0)).any():
                    a['JOINTS_0'] = array(np.where(head, 1, j), 'VEC4', 'H')
                continue
            if d.min() > 0:
                continue
            tris = read(p['indices']).reshape(-1, 3)
            # Every cut edge gets a matching set of vertices on the stretch bands.
            # At rest the bands collapse back onto the unbroken original surface.
            verts, normals, tex, joints, weights, faces, cache = [], [], [], [], [], [], {}
            def emit(k, band):
                key = (k, band)
                if key in cache:
                    return cache[key]
                if isinstance(k, tuple):
                    i, h = k
                    t = float(d[i]/(d[i]-d[h]))
                    pos, n, u = [q[i]*(1-t)+q[h]*t for q in [v,norm,uv]]
                    bone = 1 if band == 0 else 2 if band == rings else first+band-1
                    js, ws = [bone,0,0,0], [1,0,0,0]
                else:
                    pos, n, u = v[k], norm[k], uv[k]
                    # Reassign only the opposing side's weights, preserving the jaw and eyelids.
                    js = np.where(head[k] == (band == rings), j[k], 2 if band else 1)
                    ws = w[k]
                cache[key] = len(verts)
                verts.append(pos); normals.append(n); tex.append(u); joints.append(js); weights.append(ws)
                return len(verts)-1
            for tri in tris:
                up = d[tri] > 0
                if up.all() or not up.any():
                    faces.extend(emit(i, rings if up[0] else 0) for i in tri)
                    continue
                for band in [0, rings]:
                    poly = []
                    for i, h in zip(tri, np.roll(tri, -1)):
                        if (d[i] > 0) == bool(band):
                            poly.append(i)
                        if (d[i] > 0) != (d[h] > 0):
                            poly.append(tuple(sorted([i,h])))
                    for m in range(1,len(poly)-1):
                        faces.extend([emit(poly[0],band),emit(poly[m],band),emit(poly[m+1],band)])
                    if band:
                        continue
                    for i,h in zip(poly,poly[1:]+poly[:1]):
                        if isinstance(i,tuple) and isinstance(h,tuple):
                            for r in range(rings):
                                aa,bb,cc,dd = emit(i,r), emit(h,r), emit(h,r+1), emit(i,r+1)
                                faces.extend([bb,aa,dd,dd,cc,bb])
            shape_throat(nodes, ibm[2], verts, normals, tex, cache)
            a.update(POSITION=array(verts,'VEC3'), NORMAL=array(normals,'VEC3'),
                     TEXCOORD_0=array(tex,'VEC2'), JOINTS_0=array(joints,'VEC4','H'), WEIGHTS_0=array(weights,'VEC4'))
            p['indices'] = array(faces,'SCALAR','I')
        for r in range(1, rings):
            skin['joints'].append(len(nodes))
            nodes[1]['children'].append(len(nodes))
            nodes.append(dict(name='Band'+str(r),translation=nodes[2]['translation']))
            ibm.append(ibm[2])
        skin['inverseBindMatrices'] = array(ibm,'MAT4')
        scene = gltf['scenes'][0]
        scene['nodes'] = [i for i in scene['nodes'] if not nodes[i]['name'].startswith('Sleeve')]

    gltf.update(images=[],textures=[])
    packed = {}
    def image(key):
        if key not in packed:
            packed[key] = len(gltf['images'])
            shutil.copyfile(source / (key+'.jpg'), out / (key+'.jpg'))
            gltf['images'].append(dict(uri=key+'.jpg'))
            gltf['textures'].append(dict(source=packed[key]))
        return dict(index=packed[key])
    for mat in gltf['materials']:
        code = mat['name'].removeprefix('Surface')
        albedo, normal = maps[code]
        eye = code in ['29','30','31']
        metal = code == '26'
        base = image(albedo)
        mat.update(doubleSided=True,pbrMetallicRoughness=dict(baseColorTexture=base,
                   roughnessFactor=.23 if eye or metal else .66, metallicFactor=.32 if metal else 0))
        if eye:
            mat.update(emissiveTexture=base,emissiveFactor=[.06,.05,.047])
        if normal:
            mat.update(normalTexture=dict(**image(normal+'_n'),scale=.63))
    gltf['buffers'][0]['byteLength'] = len(buf)
    body = json.dumps(gltf, separators=(',',':')).encode()
    body += b' '*(-len(body)%4)
    (out / (dest+'.glb')).write_bytes(struct.pack('<4sIIII',b'glTF',2,len(body)+len(buf)+28,len(body),0x4e4f534a)
                                    + body + struct.pack('<II',len(buf),0x004e4942) + buf)
    print(dest, len(buf))

for i, (name,dest) in enumerate(zip(['Bristle','Foxy','Scubby','Toar','CupCake','Gerk'],
                                    ['pig','fox','dog','bull','rabbit','rhino'])):
    convert(name,dest)
    shutil.copyfile(source / ('guest%d.png'%i), out / (dest+'.png'))
convert('Verdict','revolver')
