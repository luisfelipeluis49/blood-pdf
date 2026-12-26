/* @ts-self-types="../language.d.ts" */
/*
From hyph-oc.tex of https://github.com/hyphenation/tex-hyphen, written in another form by hyphens/build.mjs:

title: Hyphenation patterns for Occitan
copyright: Copyright (C) 2016 Claudio Beccari
notice: This file is part of the hyph-utf8 package.
    See http://www.hyphenation.org/tex for more information.
language:
    name: Occitan
    tag: oc
version: 0.1 2016/02/04
authors:
  -
    name: Claudio Beccari
    contact: claudio.beccari (at) gmail.com
licence:
    - This file is available under any of the following licences:
    -
        name: MIT
        url: https://opensource.org/licenses/MIT
        text: >
            Permission is hereby granted, free of charge, to any person
            obtaining a copy of this software and associated documentation
            files (the “Software”), to deal in the Software without
            restriction, including without limitation the rights to use,
            copy, modify, merge, publish, distribute, sublicense, and/or sell
            copies of the Software, and to permit persons to whom the
            Software is furnished to do so, subject to the following
            conditions:

            The above copyright notice and this permission notice shall be
            included in all copies or substantial portions of the Software.

            THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND,
            EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
            OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
            NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
            HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
            WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
            FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
            OTHER DEALINGS IN THE SOFTWARE.
    -
        name: LPPL
        version: 1
        or_later: true
        url: https://latex-project.org/lppl/
*/
export default {
  lang: "oc",
  words: "",
  patterns: {
    "1/1": "bcdfghjklmnpqrstvxzçïü",
    "22/1": "'",
    "002/2": ".s",
    "02/2": "blbrclcrdrflfrglgrlhnhphplprrhrüshtgthtjtltrtzvlvr",
    "022/2": "chgükhqü",
    "102/2": "qu",
    "2/2": "b'b.bbbdbmbnbsbtc'c.cccmcncqcsctczd'd.dddgdmdsdvf'f.fffnftg'g.gdgfgggmgngsgvh'h.hphtj'k'kkl.lblcldlflglklllmlnlplqlrlsltlvm'm.mbmlmmmnmpmqmrmvn'n.nbncndnfngnjnlnmnnnpnqnrnsntnvnxnçp'p.pnpppsptpzq'r'r.rbrcrdrfrgrlrmrnrprqrrrsrtrvrzrçs.sbscsdsfsgsjskslsmsnspsrssstsvszt.tbtctdtftmtntptqtttvvvw'x'x.xtxxz.ç.",
    "001/3": "ioi",
    "0021/3": ".ex",
    "01/3": "aiaaieaioaiueiuoiaoieoiooiu",
    "023/3": "nsfnsm",
    "032/3": "lft",
    "1/3": "ii.",
    "2/3": "ch.l''l'.lh.nh.ns.phpphtrt.sc.sh'sh.st.t''t'.tg.tz.v''v'.z''z'.",
    "22/3": "stbstcstdstfstgstmstnstpstqstssttstv",
    "223/3": "stl",
    "23/3": "sph",
    "4/3": "s''s'.",
    "01/4": "aor.ior.",
    "2/4": "ch'.",
    "32/4": "pneupsic",
    "000001/5": ".anti",
    "00023/5": ".subr",
    "2/5": "ch''.",
    "000001/6": ".parai.parau",
    "00023/6": ".sublu",
    "01/6": "aoira.ioira.",
    "0000001/7": ".protoa.protoe.protoi.protou",
    "00000021/7": ".circum",
    "0000032/7": ".antimn",
  },
};
