"""替画画软件站位：一张铺满屏幕的画布，用来看钉图是不是一直在别的窗口前面。"""
import sys, tkinter as tk
from pathlib import Path
from PIL import Image, ImageTk
root = tk.Tk(); root.title("Drawing"); root.configure(bg="#3a3940"); root.state("zoomed"); root.update()
layers = [Image.open(Path(sys.argv[1]) / f"{name}.webp").convert("RGBA") for name in ("flat", "shade", "line")]
flat = Image.new("RGBA", layers[0].size, "#f4ecdd")
for one in layers: flat.alpha_composite(one.resize(flat.size))
flat.thumbnail((900, root.winfo_height() - 80))
photo = ImageTk.PhotoImage(flat.convert("RGB")); tk.Label(root, image=photo, bd=0).place(relx=.98, rely=.5, anchor="e"); root.mainloop()
