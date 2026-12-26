/* @ts-self-types="../language.d.ts" */
/*
From hyph-rm.tex of https://github.com/hyphenation/tex-hyphen, written in another form by hyphens/build.mjs:

title: Hyphenation patterns for Romansh
copyright: Copyright (C) 2012 Claudio Beccari, 2024 far.ch
notice: This file is part of the hyph-utf8 package.
    See http://www.hyphenation.org/tex for more information.
language:
    name: Romansh
    tag: rm
version: 2.0 2024-10-29
authors:
  - name: Claudio Beccari
    contact: claudio.beccari (at) gmail.com
  -
    name: Martin Cantieni, far.ch
    contact: da@far.ch
licence:
    - This file may be distributed under any of the following licences:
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
    -
        name: LPPL
        version: 1.3
        or_later: true
        status: maintained
        maintainer: far.ch, da@far.ch
changes:
    - 2012-01-14 - First release 1.0
    - 2012-04-10 - Version 1.1. Fix inconsistencies.
    - 2024-10-29 - Version 2.0. Added and replaced lots of patterns, all Romansh idioms taken into account
*/
export default {
  lang: "rm",
  words: "",
  patterns: {
    "1/1": "bcdfghjklmnpqrtvwxz",
    "12/1": "s",
    "002/2": ".c.d.z",
    "01/2": "yi",
    "02/2": "blbrchclcrdrewflfrghglgngrhlkhklkrlhljphplprrhscsdspsttgthtltrtstzvlvrwhzr",
    "2/2": "b.bbbcbdbfbmbnbpbsbtbvc.cbcdcfckcmcncqcsctczd.dbdddgdldmdndpdtdvdwf.fbfgfnfsftg.gbgdgfgggmgpgsgtgvgwgzh.hbhdhhhmhnhrhvj.k.kfkgkkkmksktl.lblcldlglklmlnlplqlrlsltlvlwlzm.mbmcmfmlmnmpmqmrmsmtmvmwn.nbncndnfngnknlnmnpnqnrnsntnvnzp.pdpnpsptpzq.qqr.rbrcrdrfrgrkrlrmrnrprqrsrtrvrwrxrzszt.tbtctdtftmtntptvtwv.vcvvw.x.xbxcxfxhxmxpxtxwz.zbzdzlznzpzsztzv",
    "21/2": "wy",
    "23/2": "ccffllmmnnpprrslssttzz",
    "232/2": "lf",
    "4/2": "s.",
    "002/3": ".pschrtzswar",
    "01/3": "aieaiuauoayaeiuoiaoieoiooiuyou",
    "022/3": "stg",
    "0222/3": "sch",
    "0223/3": "rts",
    "023/3": "ngntts",
    "043/3": "ssm",
    "2/3": "at.chbchhchnsh.shmst.stbstcstdstfstmstnstpstssttstvtzkvs.",
    "202/3": "ght",
    "232/3": "spn",
    "32/3": "pne",
    "4/3": "ch.ds.gl.gn.js.ns.ph.tg.ts.xs.",
    "00001/4": ".bio.pre",
    "00012/4": ".ozi",
    "00023/4": ".dis",
    "0021/4": ".exe",
    "0032/4": ".apnhipn",
    "02/4": "dsch",
    "23/4": "nsch",
    "32/4": "psic",
    "34442/4": "tsch",
    "4/4": "gls.gns.sch.sps.stg.tgs.",
    "43/4": "zcha",
    "000001/5": ".anti.opto.para",
    "000003/5": ".free",
    "000021/5": ".welt",
    "0001/5": ".reac",
    "00012/5": ".coop",
    "000201/5": "amegl",
    "00023/5": ".conj.subj.subr.wagn",
    "0003/5": "atgna",
    "0004/5": "lùnga",
    "00043/5": ".caps",
    "0034/5": "bunga",
    "023/5": "nsfer",
    "2/5": "nheitschs.",
    "4/5": "dsch.tsch.",
    "0000001/6": ".narco",
    "0000023/6": ".frank",
    "0000032/6": ".ortop.polip",
    "0000203/6": ".share",
    "000023/6": ".plusq",
    "0002003/6": ".extra",
    "00021/6": "giuvna",
    "00023/6": ".sublu",
    "00032/6": ".lipsa",
    "00043/6": "omisduprosma",
    "00304/6": "antieronline",
    "4/6": "tschs.",
    "00000001/7": ".contro",
    "00000021/7": ".circum",
    "0000023/7": ".transc.transd.transf.transl.transn.transp.transr.transt",
    "0000032/7": ".antimn",
    "00012/7": ".reiscr",
    "000303/7": ".ozande",
    "0004/7": ".ouvra.",
    "00304/7": "antiera",
    "00403/7": "exempel",
    "0000023/8": ".transac",
    "000003/8": ".eschan.",
    "0002403/8": ".dischoc",
    "0003034/8": "persunga",
    "0004003/8": ".vischna",
    "000444/8": ".ticket.",
    "00343/8": "disegnar",
    "004003/8": "exaimpel",
    "000043/9": ".cresmar.",
    "00040003/9": ".pitschna",
    "0004003/9": ".muschna.",
    "00045/9": ".podcast.",
    "000445/10": ".wellness.",
    "000405/11": ".highlight.",
    "000034034403/13": ".giuventetgna",
    "0004303003/13": ".perencunter.",
  },
};
