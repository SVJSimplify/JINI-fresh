"""A window that tells Windows nothing about itself, like a game: only pixels."""
import tkinter as tk

root = tk.Tk()
root.title("Jini Picture Window")
root.geometry("520x300+520+60")
c = tk.Canvas(root, width=520, height=300, bg="white", highlightthickness=0)
c.pack()
c.create_text(260, 60, text="Space Garden", font=("Segoe UI", 28), fill="black")
c.create_rectangle(140, 150, 380, 220, fill="#dddddd", outline="black")
c.create_text(260, 185, text="Start game", font=("Segoe UI", 24), fill="black")
c.bind("<Button-1>", lambda e: root.title("Jini Picture Window started" if 140 < e.x < 380 and 150 < e.y < 220 else "Jini Picture Window missed"))
root.mainloop()
