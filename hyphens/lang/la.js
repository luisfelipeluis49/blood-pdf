/* @ts-self-types="../language.d.ts" */
/*
From hyph-la.tex of https://github.com/hyphenation/tex-hyphen, written in another form by hyphens/build.mjs:

title: Hyphenation patterns for modern and medieval Latin
copyright: Copyright (C) 1999-2016 Claudio Beccari
notice: This file is part of the hyph-utf8 package.
    See http://www.hyphenation.org/tex for more information.
language:
    name: Latin
    tag: la
version: 3.201 2016-08-28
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
changes:
    -
        date: 1999
        version: 1.0
        author: Claudio Beccari
        description: First public release
    -
        date: 2007-04-16
        version: 3.1
        author: Claudio Beccari
    -
        date: 2010-05-31
        author: Claudio Beccari
        description: Removal of OT1 support
    -
        date: 2010-06-01
        version: 3.2
        author: Claudio Beccari
        description: Removal of pattern 2'2
    -
        date: 2014-06-04
        version: 3.2a
    -
        date: 2016-08-28
        version: 3.201
        author: Claudio Beccari
        description: updated header with MIT licence notice;
                  added few missing patterns
*/
export default {
  lang: "la",
  words: "",
  patterns: {
    "01/1": "æœ",
    "1/1": "bcdfghjklmnprtvxz",
    "12/1": "s",
    "02/2": "blbrclcrdrflfrglgngrphplprrhthtltrvlvr",
    "022/2": "chkh",
    "102/2": "qu",
    "2/2": "b.bbbcbdbmbnbsbtc.cccmcncqcsctczd.dddgdmdsdvf.fffnftg.gdgfgggmgsgvh.hphtkkl.lblcldlflglklllmlnlplqlrlsltlvm.mbmlmmmnmpmqmrmvn.nbncndnfngnlnmnnnpnqnrnsntnvnxp.pnpppsptpzr.rbrcrdrfrgrlrmrnrprqrrrsrtrvrzs.t.tbtctdtftgtmtntptqtttvvvx.xtxxz.",
    "23/2": "ss",
    "001/3": "aeaaeoaeuioi",
    "0021/3": ".ex",
    "0023/3": ".ob",
    "003/3": "uou",
    "01/3": "aiaaieaioaiuauaaueauiauoauueiueuaeueeuieuoeuuiuaiueiuiiuoiuuoiaoieoiooiuouaoueouiouoouuuuauueuuiuuouuu",
    "023/3": "nsfnsm",
    "032/3": "lft",
    "2/3": "phpphtst.stbstcstdstfstgstmstnstpstqstssttstv",
    "203/3": "stl",
    "23/3": "sph",
    "0023/4": ".abl",
    "021/4": "aluaaluealuialuoaluuamuaamueamuiamuoamuuanuaanueanuianuoanuuaruaaruearuiaruoaruueluaelueeluieluoeluuemuaemueemuiemuoemuuenuaenueenuienuoenuueruaerueeruieruoeruuiluailueiluiiluoiluuimuaimueimuiimuoimuuinuainueinuiinuoinuuiruairueiruiiruoiruuoluaolueoluioluooluuomuaomueomuiomuoomuuonuaonueonuionuoonuuoruaorueoruioruooruuuluaulueuluiuluouluuumuaumueumuiumuoumuuunuaunueunuiunuounuuuruaurueuruiuruouruu",
    "32/4": "pneupsic",
    "000001/5": ".anti",
    "00023/5": ".subr",
    "23/5": "sdem.sque.",
    "000001/6": ".parai.parau",
    "00023/6": ".sublu",
    "00000021/7": ".circum",
    "0000032/7": ".antimn",
    "00021/7": ".coniun",
    "00023/8": ".discine",
  },
};
