"""Isolate parallelism from the fast kernel. Reverse order to check warm-up bias."""
import micro

try:
    paths = micro.wall(1000)
    expected = micro.bench(paths,4,"base")
    for workers,batch,mode in [(2,16,"base"),(1,16,"base"),(4,64,"base"),(4,16,"fast")]:
        assert expected == micro.bench(paths,workers,mode,batch)
finally:
    for child in micro.children:
        child.stdin.close()
        child.wait()
