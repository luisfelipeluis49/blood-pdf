/* @ts-self-types="../language.d.ts" */
/*
From hyph-it.tex of https://github.com/hyphenation/tex-hyphen, written in another form by hyphens/build.mjs:

title: Hyphenation patterns for Italian
copyright: Copyright (C) 2008-2011 Claudio Beccari
notice: This file is part of the hyph-utf8 package.
    See http://www.hyphenation.org/tex for more information.
language:
    name: Italian
    tag: it
version: 4.9 2014/04/22
authors:
  -
    name: Claudio Beccari
    contact: claudio.beccari (at) gmail.com
licence:
    - This file is available under any of the following licences:
    -
        name: LPPL
        version: 1.3
        or_later: true
        url: http://www.latex-project.org/lppl.txt
        status: maintained
        maintainer: Claudio Beccari, e-mail claudio dot beccari at gmail dot com
    -
        name: MIT
        url: https://opensource.org/licenses/MIT
        text: >
            Permission is hereby granted, free of charge, to any person
            obtaining a copy of this software and associated documentation
            files (the "Software"), to deal in the Software without
            restriction, including without limitation the rights to use,
            copy, modify, merge, publish, distribute, sublicense, and/or sell
            copies of the Software, and to permit persons to whom the
            Software is furnished to do so, subject to the following
            conditions:

            The above copyright notice and this permission notice shall be
            included in all copies or substantial portions of the Software.

            THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
            EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
            OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
            NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
            HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
            WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
            FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
            OTHER DEALINGS IN THE SOFTWARE.
changes:
    - 2014-04-22 - Add few patterns involving `h'
    - 2011-08-16 - Change the licence from GNU LGPL into LPPL v1.3.
    - 2010-05-24 - Fix for Italian patterns for proper hyphenation of -ich and Ljubljana.
    - 2008-06-09 - Import of original ithyph.tex into hyph-utf8 package.
    - 2008-03-08 - (last change in ithyph.tex)
*/
export default {
  lang: "it",
  words: "",
  patterns: {
    "1/1": "bcdfghjklmnpqrtvwxz",
    "12/1": "s",
    "22/1": "'",
    "002/2": ".c.d.h.j.k.t.z",
    "01/2": "yi",
    "02/2": "blbrchclcrdrewflfrghglgngrhlkhklkrlhljphplprrhthtltrtstzvlvrwh",
    "2/2": "b'b.bbbcbdbfbmbnbpbsbtbvc'c.cbcccdcfckcmcncqcsctczd'd.dbdddgdldmdndpdsdtdvdwf'f.fbfffgfnfsftg'g.gbgdgfgggmgpgsgtgvgwgzh'h.hbhdhhhmhnhrhvj'j.k'k.kfkgkkkmksktl.lblcldlglklllmlnlplqlrlsltlvlwlzm'm.mbmcmfmlmmmnmpmqmrmsmtmvmwn'n.nbncndnfngnknlnmnnnpnqnrnsntnvnzp'p.pdpnpppsptpzq'q.qqr'r.rbrcrdrfrgrkrlrmrnrprqrrrsrtrvrwrxrzszt.tbtctdtftgtmtntptttvtwv.vcvvw'w.x'x.xbxcxfxhxmxpxtxwz.zbzdzlznzpzsztzvzz",
    "21/2": "wy",
    "23/2": "ss",
    "232/2": "lf",
    "4/2": "s.",
    "002/3": ".pschrtzswar",
    "01/3": "aiaaieaioaiuauoayaeiuoiaoieoiooiuyou",
    "0223/3": "rts",
    "023/3": "ngntts",
    "043/3": "ssm",
    "2/3": "at.ch.chbchhchnl''l'.sh'sh.shmstbstcstdstfstgstmstnstpstssttstvt''t'.th.tzkv''v'.z''z'.",
    "202/3": "ght",
    "232/3": "spn",
    "32/3": "pne",
    "4/3": "s''s'.",
    "00001/4": ".bio.pre",
    "0002/4": ".phl.phr",
    "0032/4": ".apnhipn",
    "2/4": "ch'.",
    "32/4": "psictsch",
    "000001/5": ".anti.opto.para",
    "000003/5": ".free",
    "000021/5": ".welt",
    "00023/5": ".subr.wagn",
    "00043/5": ".caps",
    "0021/5": ".exeu",
    "023/5": "nsfer",
    "2/5": "ch''.nheit",
    "0000001/6": ".narco",
    "0000023/6": ".frank",
    "0000032/6": ".ortop.polip",
    "0000203/6": ".share",
    "00023/6": ".sublu",
    "00032/6": ".lipsa",
    "00000001/7": ".contro",
    "00000021/7": ".circum",
    "0000023/7": ".transc.transd.transl.transn.transp.transr.transt",
    "0000032/7": ".antimn",
    "00012/7": ".reiscr",
    "00023/8": ".discine",
  },
};
