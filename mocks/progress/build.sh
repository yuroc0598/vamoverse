cd "$(dirname "$0")"
H=../step2-tour/html
C=../phase-c
cat $H/a0-head.html $H/b1-dates.js $H/b2-data.js $H/m1-core.js $H/m1b-photos.js $H/m2-cal.js $H/m3-entry.js $H/m4-students-chat.js $H/m5-find-me.js $H/m5b-players.js $H/m6-plus.js $C/c2a-chat-data.js $C/c2b-chat-screens.js $C/c3-swipe.js $C/c4-connect.js s1-progress.js s2-progress-tour.js $H/z0-init.js $H/z9-tail.html | sed -e 's#<title>Vamoverse · step 2 tour</title>#<title>Vamoverse · Progress tour</title>#' -e 's#^const START = () => { setPerson(.a.); goTab(.chat.); };#const START_C = null;#' > index.html
