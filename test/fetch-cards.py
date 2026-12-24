import json,os,sys,time,urllib.request,random
from concurrent.futures import ThreadPoolExecutor
D=sys.argv[1]; os.makedirs(D,exist_ok=True)
def get(u):
    for k in range(4):
        try: return urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"mtg-binder-scanner/0.1","Accept":"*/*"}),timeout=30).read()
        except Exception as e: err=e; time.sleep(1+k)
    raise err
for s in sys.argv[2:]:
    os.makedirs(f"{D}/{s}",exist_ok=True); u=f"https://api.scryfall.com/cards/search?q=e%3A{s}&unique=prints&order=set&include_extras=true&include_variations=true"; cards=[]
    while u:
        d=json.loads(get(u)); cards+=d["data"]; u=d.get("next_page"); time.sleep(.6)
    json.dump(cards,open(f"{D}/{s}.json","w"))
    jobs=[]; random.seed(1)
    starts=set()
    for p in range(12): starts.add(random.randrange(0,max(1,len(cards)-9)))
    json.dump(sorted(starts),open(f"{D}/{s}-pages.json","w"))
    big={i+k for i in starts for k in range(9)}
    for i,c in enumerate(cards):
        faces=[c["image_uris"]] if "image_uris" in c else [f["image_uris"] for f in c.get("card_faces",[]) if "image_uris" in f]
        for f,iu in enumerate(faces):
            jobs.append((iu["small"],f"{D}/{s}/{i}-{f}-s.jpg"))
            if i in big and f==0: jobs.append((iu["normal"],f"{D}/{s}/{i}-n.jpg"))
    def dl(j):
        if not os.path.exists(j[1]): open(j[1],"wb").write(get(j[0]))
    with ThreadPoolExecutor(8) as ex: list(ex.map(dl,jobs))
    print(s,len(cards),len(jobs),[c["collector_number"] for c in cards][-5:])
