import json
import random
import math
from scipy.spatial import Delaunay

SEED = 42
random.seed(SEED)

def point_in_polygon(x, y, poly):
    n = len(poly)
    inside = False
    p1x, p1y = poly[0]
    for i in range(1, n + 1):
        p2x, p2y = poly[i % n]
        if y > min(p1y, p2y):
            if y <= max(p1y, p2y):
                if x <= max(p1x, p2x):
                    if p1y != p2y:
                        xints = (y - p1y) * (p2x - p1x) / (p2y - p1y) + p1x
                    if p1x == p2x or x <= xints:
                        inside = not inside
        p1x, p1y = p2x, p2y
    return inside

# 1. Define smooth Cranium arc
CRANIUM = []
# Arc from left (180 deg) to right (0 deg)
for i in range(180, -1, -15):
    rad = math.radians(i)
    # Center 300,300, radius 160
    x = 300 + 160 * math.cos(rad)
    y = 300 - 160 * math.sin(rad)
    CRANIUM.append((x, y))
# Close the cranium bottom flat
CRANIUM.append((460, 300))
CRANIUM.append((140, 300))

# 2. Define Lower Face (tapering to chin)
LOWER_FACE = [
    (460, 300), 
    (440, 380), 
    (380, 450), 
    (300, 480), # Chin
    (220, 450), 
    (160, 380), 
    (140, 300)
]

# 3. Define Thin Coiling Ribbon from chin downwards
RIBBON = [
    (300, 480), (320, 520), (280, 560), (330, 620), (280, 680), (320, 740),
    # Return back up with ~20-30px thickness
    (300, 740), (260, 680), (310, 620), (260, 560), (300, 520), (270, 480)
]

def bounding_box(poly):
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    return min(xs), max(xs), min(ys), max(ys)

def generate_points_in_poly(poly, count):
    minx, maxx, miny, maxy = bounding_box(poly)
    pts = []
    while len(pts) < count:
        x = random.uniform(minx, maxx)
        y = random.uniform(miny, maxy)
        if point_in_polygon(x, y, poly):
            pts.append((x, y))
    return pts

def poly_centroid(poly):
    cx = sum(p[0] for p in poly) / len(poly)
    cy = sum(p[1] for p in poly) / len(poly)
    return cx, cy

# Generate points
points = []
points.extend(generate_points_in_poly(CRANIUM, 35))
points.extend(generate_points_in_poly(LOWER_FACE, 90))
points.extend(generate_points_in_poly(RIBBON, 30))

# Add boundary points and midpoints to ensure crisp silhouette
for poly in [CRANIUM, LOWER_FACE, RIBBON]:
    for p in poly:
        if p not in points:
            points.append(p)
    # Subdivide edges
    for i in range(len(poly)):
        p1 = poly[i]
        p2 = poly[(i + 1) % len(poly)]
        mid = ((p1[0]+p2[0])/2, (p1[1]+p2[1])/2)
        if mid not in points:
            points.append(mid)

# Triangulate all points
tri = Delaunay(points)

# Desaturated Jewel Tones (Reduced saturation by 20-30%, balanced mix)
# Teal, Green, Blue, Purple, Magenta, Orange, Gold
VIBRANT_COLORS = [
    "#347c7c", "#4a9c8c", # Teal
    "#3c8c5c", "#56a876", # Green
    "#4062a8", "#5c7bc4", # Cobalt/Blue
    "#7652a8", "#8b6bc2", # Violet/Purple
    "#a8407c", "#c25c96", # Magenta/Pink
    "#ba6a38", "#d18654", # Orange
    "#b89c3c", "#d1b656", # Gold
]

# Pale skin tones (mint/cream)
SKIN_TONES = [
    "#e8f2eb", "#dceae1", "#e3ede6", "#d1e3d7", "#e8ebe3", "#dde0d5"
]

facets = []
for simplex in tri.simplices:
    p1, p2, p3 = points[simplex[0]], points[simplex[1]], points[simplex[2]]
    triangle = [p1, p2, p3]
    cx, cy = poly_centroid(triangle)
    
    if point_in_polygon(cx, cy, CRANIUM):
        region = "cranium"
        color = random.choice(SKIN_TONES)
    elif point_in_polygon(cx, cy, LOWER_FACE):
        region = "lower_face"
        color = random.choice(VIBRANT_COLORS)
    elif point_in_polygon(cx, cy, RIBBON):
        region = "ribbon"
        color = random.choice(VIBRANT_COLORS)
    else:
        continue
        
    pts_str = " ".join([f"{p[0]:.1f},{p[1]:.1f}" for p in triangle])
    facets.append({
        "points": pts_str,
        "color": color,
        "region": region
    })

print(f"Generated {len(facets)} facets inside regions.")
facets.sort(key=lambda f: (f["region"], f["points"]))

out_path = r"d:\projects\code-assistant\frontend\src\faceMesh.data.ts"
with open(out_path, "w") as f:
    f.write("// AUTO-GENERATED MESH DATA\n")
    f.write("export interface Facet {\n")
    f.write("  points: string;\n")
    f.write("  color: string;\n")
    f.write("  region: string;\n")
    f.write("}\n\n")
    f.write("export const MESH_FACETS: Facet[] = ")
    f.write(json.dumps(facets, indent=2))
    f.write(";\n")

print(f"Saved to {out_path}")
