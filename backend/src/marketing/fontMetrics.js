// Character widths of Noto Sans Bold (the render worker's font), in em, measured with the worker's own text renderer
// (sharp / Pango, server/fonts/NotoSans-Bold.ttf in the Creator Portal). Planning lines with the real widths means the
// renderer never has to re-wrap a line ("DOWNLOAD NOW" is 8.8 em, not the 7.7 em an average-letter estimate gives).
// Regular-weight text is planned with the bold widths too, which errs on the wide (safe) side.
const BOLD_EM = {"0":0.57,"1":0.57,"2":0.57,"3":0.57,"4":0.57,"5":0.57,"6":0.57,"7":0.57,"8":0.57,"9":0.57," ":0.26,"!":0.28,"\"":0.48,"#":0.645,"$":0.57,"%":0.9,"&":0.75,"'":0.265,"(":0.34,")":0.34,"*":0.54,"+":0.57,",":0.285,"-":0.32,".":0.28,"/":0.415,":":0.28,";":0.285,"<":0.57,"=":0.57,">":0.57,"?":0.475,"@":0.9,"A":0.69,"B":0.665,"C":0.622,"D":0.73,"E":0.56,"F":0.55,"G":0.725,"H":0.765,"I":0.39,"J":0.33,"K":0.665,"L":0.56,"M":0.945,"N":0.815,"O":0.79,"P":0.62,"Q":0.79,"R":0.655,"S":0.55,"T":0.593,"U":0.755,"V":0.65,"W":0.965,"X":0.67,"Y":0.625,"Z":0.58,"[":0.33,"\\":0.415,"]":0.33,"^":0.57,"_":0.41,"`":0.365,"a":0.6,"b":0.63,"c":0.515,"d":0.63,"e":0.595,"f":0.385,"g":0.63,"h":0.65,"i":0.3,"j":0.3,"k":0.62,"l":0.3,"m":0.975,"n":0.65,"o":0.625,"p":0.63,"q":0.63,"r":0.445,"s":0.5,"t":0.435,"u":0.65,"v":0.57,"w":0.855,"x":0.58,"y":0.57,"z":0.495,"{":0.395,"|":0.55,"}":0.395,"~":0.57,"’":0.215,"‘":0.215,"“":0.445,"”":0.445,"—":1,"–":0.5,"…":0.855,"é":0.595,"•":0.375};
// Anything not measured (accents, symbols) is planned as a wide capital.
const UNKNOWN_EM = 0.8;

// Width in pixels of one line at `size` px with `spacing` px of letter spacing after every character (as Pango adds it).
function textWidth(text, size, spacing = 0) {
  let em = 0;
  let count = 0;
  for (const ch of String(text)) { em += BOLD_EM[ch] ?? UNKNOWN_EM; count += 1; }
  return em * size + count * spacing;
}

module.exports = { textWidth, BOLD_EM };
