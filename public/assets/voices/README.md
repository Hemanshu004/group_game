Character voice clips: `<character>_<category>.mp3`

    hemanshu_tap.mp3       tapping the character anywhere
    hemanshu_drop.mp3      deployed in battle
    hemanshu_battle_1.mp3  every 15 s while alive in battle (add battle_2, battle_3, … for variety)
    hemanshu_ability.mp3   ability used
    hemanshu_win.mp3       battle won (end screen)
    hemanshu_defeat.mp3    battle lost, or the hero falls in battle

Characters: hemanshu, shailendra, kanishka, aarya, nirmal, subhash.
A missing category plays any other clip of that character; no clips = silent.

Clips in other formats (.opus .ogg .m4a .wav .webm .aac): drop them here with the same
names and run `npm run voices` (needs ffmpeg: `brew install ffmpeg`). It trims silence,
evens out the volume, caps each clip at 4 s and writes a mono MP3 with the same name;
the original moves to `voices-src/`.
