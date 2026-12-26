/* @ts-self-types="../language.d.ts" */
/*
From hyph-sl.tex of https://github.com/hyphenation/tex-hyphen, written in another form by hyphens/build.mjs:

title: Hyphenation patterns for Slovenian
copyright: Copyright (C) 1990 Matjaž Vrečko
notice: This file is part of the hyph-utf8 package.
    See http://www.hyphenation.org/tex for more information.
language:
    name: Slovenian
    tag: sl
version: 2.3
authors:
  -
    name: Matjaž Vrečko
    affiliation: TeXCeX
    contact: matjaz (at) mg-soft.si
licence:
    - This file is available under any of these licences:
    -
        name: LPPL
        version: 1
        or_later: true
        url: http://www.latex-project.org/lppl/lppl-1-0.html
    -
        name: MIT
        url: https://opensource.org/licences/MIT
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
    - 1990       First version of `hyphen.si' (Matjaž Vrečko, TeXCeX)

    - >
        Some cosmetic changes done later on, but none of these apply any more;
        the patterns are still the same as they were originally:
    - 1994-05-17 Use of code page 852 in patterns (Leon Žlajpah)
    - 1995-04-06 Release of `sihyph21.tex'
    - 1995-06-20 >
            Added \slovenehyphenmins
            Release of `sihyph22.tex'
    - 1997-15-04 >
            Some changes concerning "c, "s, "z and ...
            Release of `sihyph23.tex'
    - 2007-01-20 >
            `sihyph23.tex' renamed to `slhyph.tex'
            (sl is the proper language code for Slovenian)
*/
export default {
  lang: "sl",
  words: "",
  patterns: {
    "001/2": "bebibofefugogujukikolelonanenupeporerirosisutuči",
    "002/2": "quvzwo",
    "008/2": ".č.š.ž",
    "01/2": "aaabacadafagahaiajakalamanaoapasatavačašažbhbmbzbžeaebecedeeefegeheiejekelemenepesetevezečešežiaibicidifigihiiijikiliminipirisitiuivixizišižoaobocodoeofogohoiojokolomonoooposotouovoyozočošožrfrrržtfubucudueufuguhuiujulumunupusutuvuzučušužvfvgxfyjylywzczgztzšzž",
    "011/2": "aeaueoeuieio",
    "012/2": "zv",
    "02/2": "dedošč",
    "021/2": "li",
    "1/2": "fahuknscspwayeziznzozučjčl",
    "11/2": "zr",
    "12/2": "za",
    "2/2": "ccckewftjhnčvč",
    "21/2": "bcbdbkbnbsbtbvbčbšcnctdbdcdddgdhdjdkdpdsdtdvdčdšfnfsgdgthkhnhthčhšjbjcjdjgjkjljmjnjpjrjsjtjvjzjčjškckdkmktlblcldlflglhlklllmlnlplsltlvlzlčlšlžmbmcmdmfmkmmmpmsmtmvmčmšmžnbncnfngnhnknlnnnpnsntnvnznšnžpcpkpsptpšrbrcrdrgrhrjrkrlrmrnrprsrtrvrzrčršsbsfsjsstbtctdtktmtsttuavbvcvdvjvkvmvnvpvtyfzbzhzjzkzmzpzszččbčgčkčnčpčsšjžbžcžjžkžč",
    "212/2": "dzzdzz",
    "23/2": "dm",
    "232/2": "ndpč",
    "8/2": "č.š.ž.",
    "0001/3": ".is.iz.oddisjrasis",
    "0002/3": "oiz",
    "0004/3": ".stkoktaz",
    "001/3": "aftcksizlizuksckspkst",
    "0012/3": "ckozaz",
    "002/3": "adledleizezgoznozoozrozvrzlšes",
    "0021/3": "ainaobiinjuž",
    "0032/3": "ned",
    "004/3": "aksatibaubevebjezlhauheiisaleenziozbozgubjveivtk",
    "01/3": "araareariaroaruazebjackadloeraereerieroeruičaičeičiičujhinčančenčinčuoraoreoriorooruukaukeukouraureurivčavčevčizigzlizluzobzog",
    "02/3": "aukdliizroolscisknvzavzuzol",
    "021/3": "ečvodžovz",
    "03/3": "vzpzdvzkuzvn",
    "032/3": "rvj",
    "04/3": "ahmajfamzanmaphasšatfaufaulavžduredfeepefferferrewteyweztezžečdečtešphloicsikčimhndmnghngvntgntvoasobzocrokboktolroomopmrinrthsidsonubputhzomzuj",
    "1/3": "indinpinškrelizločnajnasnaznehpečstruspvivzlj",
    "2/3": "ch.ineissjosjusjučks.lj.ljkljnljsljčljšnj.njcnjknjsnjšraesk.st.stkstmvzošč.ščkščn",
    "21/3": "jodziszodzupzuz",
    "23/3": "vzk",
    "232/3": "dof",
    "3/3": "ktrste",
    "32/3": "vpavzg",
    "4/3": "bmiethhl.ighileiloirejobjožljcnjvoglopyphssc.stftz.urgvjovškzrizručopčupžmi",
    "43/3": "dvi",
    "00003/4": "ckov",
    "00004/4": "isisjraznsisoeleprez",
    "00005/4": "sonizliz",
    "0003/4": ".eksnajopetlušes",
    "00034/4": "banč",
    "0004/4": ".siseobjeobrfreujodlnezvoodlrizgrizlrizn",
    "00045/4": "osem",
    "0005/4": ".avr.ekveizenadrozdjravzsvettchotrtuutho",
    "00054/4": "gelčpevt",
    "003/4": "ajosajugajučazlaazleečlenezmovzdzavp",
    "004/4": "demneodlezmoezreizlakspolairmedrpektsubovečlvečm",
    "00404/4": "jeks",
    "0043/4": "dezinajunavzpodl",
    "0045/4": "eoznmednpevs",
    "005/4": "abbaacciadurafgaahmiahmoajfiajfoajhaajheajimajžnanmianziarxaarxoarxuasščavšiavžaaytoazfoazvpažmibovpbukibukubukvburychmackwedickdorddovčduroduumedigedobedvčedzbeffeeftaesdaevhaewleewtoezdjezglezizečdeečdiečdoečopečtiečtoečtrečupešpoffmaftvegovzikčaimhiitprivjoizmeizmoizpoičraičvrjudmketikokdkstekurolemelgčalukilukumyhindgandhinghangvinordntgantgentvinyquobglobjoockeockioddvodzdokbaokbeolreopmeoukioukuovškozloožmiphsopizopčkarejorekmrečvrozortharuklrvjoryanrždasemasevptawitexaubpouxemvidvvordzaukzazdzdju",
    "0054/4": "dovzilčkrino",
    "03/4": "bjemblepbrabbrašbrezbrobdrep",
    "034/4": "ezdr",
    "04/4": "akstazigazobazrabja.drevezobiskvnostslavstenstirstičvpijvpilvčerzgnizvenzvok",
    "043/4": "azočedoč",
    "045/4": "ajekdinoezor",
    "04545/4": "ezum",
    "05/4": "aju.bjelbjetblilblitblivbordbrascko.dlitdlivdnivdrazestaezijezishrenjaktksatkvipmnivmurnovzavsknvšekzgotzlaszlomčmes",
    "3/4": "inseintrrazlračurealrodizbirzlilzlogzlož",
    "34/4": "zvoj",
    "343/4": "inos",
    "4/4": "dinddnasdobčidorinškjimekst.ktramindminpminšplozskretindtinptnajzrezzrešzrež",
    "43/4": "dnacdnardnožtintčlet",
    "45/4": "dnapdnačdnebdnizdobdjintlizdzišč",
    "5/4": "dletoblaobroosebredčstimtemazlitzliv",
    "000004/5": "ntekssonič",
    "000006/5": ".zlizdteksnavze",
    "00004/5": ".obidizlizspodl",
    "00005/5": ".vozl.vozn",
    "00006/5": "jsist",
    "0004/5": "brezgbrezibrezr",
    "00045/5": ".podn.povs.seksnjevs",
    "0005/5": ".obitseksivozle",
    "00054/5": "erazrerazv",
    "00056/5": "ljudj",
    "0006/5": "drepnkozlonazorrevskrobidtekstvidva",
    "00065/5": "erazlevetl",
    "004/5": "azlilazlitazlivazreddemindiskrnadreordečpetlepodnavetin",
    "0045/5": "nadnjnajenpodočrazidrazorseksa",
    "005/5": "azoraazoroepnikevstvezimnobideodnalovsemoznicozniš",
    "006/5": "abrodadrl.adrlaadrobajimoajstbandgaandhiardwababbabochmbrždaddvojdispreblizedobeedobreipziekmalektreevpreevsteewindezijoezistezlomezmanečvrsfeljtfizljfourigeigegenjčgitprhuffmisertizodeizurejzveskovšekstazlavz.leipzlidž.medosmith.movš.mošt.nadranadurnajaknajočolgčaozložpodfapolobpostdpzig.rajžnravzarechtredigreibaresdarezusrezvesign.tovž.trturudmi.upčkavižg.",
    "04/5": "edobsetinšsplodstra.",
    "05/5": "bletabrežeesti.estihestil",
    "06/5": "adoblodrepzane.",
    "065/5": "olavt",
    "4/5": "tinostinsezredč",
    "45/5": "dnjač",
    "5/5": "načel",
    "65/5": "delem",
    "000006/6": "vetlet",
    "000067/6": ".predn",
    "0006/6": ".dispo",
    "006/6": "rednjureznač",
    "6/6": "tletno",
  },
};
