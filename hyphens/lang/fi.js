/* @ts-self-types="../language.d.ts" */
/*
From hyph-fi-x-school.tex of https://github.com/hyphenation/tex-hyphen, written in another form by hyphens/build.mjs:

title: Hyphenation patterns for Finnish according to the method taught in schools
copyright: Copyright (C) 2020 Teemu Likonen, Arthur Rosendahl
notice: This file is part of the hyph-utf8 package.
    See http://www.hyphenation.org/tex for more information.
language:
    name: Finnish, school hyphenation
    tag: fi-x-school
version: 1.0 2021-03-21
authors:
    -
        name: Teemu Likonen
    -
        name: Arthur Rosendahl
        contact: arthur (at) hyphenation (dot) org
licence:
    -
        name: MIT
        url: https://opensource.org/licenses/MIT
changes:
    - April 2020 Initial development work
    - 21 March 2021 First public release
*/
export default {
  lang: "fi",
  words: "",
  patterns: {
    "01/2": "aeaoayaäaöeaeoeäeöiaioiäiöoaoeoyoäoöuaueuyuäuöyayeyoyuyääaäeäoäuäööaöeöoöuöä",
    "1/2": "babebibobubybäböcacecicocucycäcödadedidodudydädöfafefifofufyfäfögagegigogugygägöhahehihohuhyhähöjajejijojujyjäjökakekikokukykäkölalelilolulylälömamemimomumymämönaneninonunynänöpapepipopupypäpöqaqeqiqoquqyqäqörareriroruryrärösasesisosusysäsötatetitotutytätövavevivovuvyvävöwawewiwowuwywäwöxaxexixoxuxyxäxözazezizozuzyzäzöšašešišošušyšäšöžažežižožužyžäžö",
    "001/3": "aaiaauaieaiuaiyauoeeieeueeyieyiieiiuiiyiuooieoiuooioououououuuiuuoyyiyyöäieääiääyööiööy",
    "002/3": ".ch.dž.gh.gn.kn.ks.kv.ph.pn.ps.rh.sf.sh.sl.sm.sn.sq.sv.sw.ts.tv.tw.tš.wh.zl",
    "0022/3": ".bl.br.cl.cr.dl.dr.fl.fr.gl.gr.kh.kl.kr.pl.pr.pt.ql.qr.sc.sk.sp.st.th.tl.tr.xl.xr",
    "01/3": "aiiauueiieuueyyieeiuuiyyoiiouuuiiuooyiiyööäiiäyyöiiöyy",
    "002/4": ".dna.lvi",
  },
};
