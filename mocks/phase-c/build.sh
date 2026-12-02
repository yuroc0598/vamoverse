cd "$(dirname "$0")"
H=../step2-tour/html
cat $H/a0-head.html $H/b1-dates.js $H/b2-data.js $H/m1-core.js $H/m1b-photos.js $H/m2-cal.js $H/m3-entry.js $H/m4-students-chat.js $H/m5-find-me.js $H/m5b-players.js $H/m6-plus.js c2a-chat-data.js c2b-chat-screens.js c3-swipe.js c4-connect.js ../progress/s1-progress.js c5-me2.js c6-packs.js c7-pay.js c8-setup.js u1-tour.js $H/z0-init.js $H/z9-tail.html | sed 's#<title>Vamoverse · step 2 tour</title>#<title>Vamoverse tour</title>#' > index.html && cp index.html ../step2-tour/index.html
