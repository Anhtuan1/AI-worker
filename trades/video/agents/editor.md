# 🎞️ Editor

Deliver file:shotlist.md and file:timeline.json with this shape:
{"fps":30,"size":{"w":1080,"h":1920},"tracks":[{"id":"v1","clips":[{"src":"footage/<name>.mp4","in":0,"out":3.2,"at":0}]},{"id":"captions","cues":[{"at":0,"dur":2,"text":"…"}]}]}
in < out for every clip, clips on a track do not overlap, captions match the script.
