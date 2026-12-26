/* @ts-self-types="../language.d.ts" */
/*
From hyph-pt.tex of https://github.com/hyphenation/tex-hyphen, written in another form by hyphens/build.mjs:

title: Hyphenation patterns for Portuguese
copyright: Copyright (C) 1987, 1994, 1996, 2015 Pedro J. de Rezende, 1996, 2015 J. Joao Dias Almeida, 2024 Leonardo Araujo and Aline Benevides
notice: This file is part of the hyph-utf8 package.
    See http://www.hyphenation.org/tex for more information.
language:
    name: Portuguese
    tag: pt
version: 1.4 2024-07-13
authors:
  -
    name: Pedro J. de Rezende
    contact: rezende (at) ic.unicamp.br
  -
    name: J. Joao Dias Almeida
    contact: jj (at) di.uminho.pt
  -
    name: Leonardo Araujo
    contact: leolca (at) gmail.com
  -
    name: Aline Benevides
    contact: benevides.aline12 (at) gmail.com
licence:
    name: BSD 3-clause licence
    url: https://opensource.org/licenses/BSD-3-Clause
    text: >
        Redistribution and use in source and binary forms, with or without
        modification, are permitted provided that the following conditions
        are met:
        * Redistributions of source code must retain the above copyright
          notice, this list of conditions and the following disclaimer.
        * Redistributions in binary form must reproduce the above copyright
          notice, this list of conditions and the following disclaimer in the
          documentation and/or other materials provided with the
          distribution.
        * Neither the name of the University of Campinas, of the University
          of Minho nor the names of its contributors may be used to endorse
          or promote products derived from this software without specific
          prior written permission.

        THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
        "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
        LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
        A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL PEDRO J. DE
        REZENDE OR J.JOAO DIAS ALMEIDA BE LIABLE FOR ANY DIRECT, INDIRECT,
        INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING,
        BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS
        OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED
        AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
        LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY
        WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
        POSSIBILITY OF SUCH DAMAGE.
changes:
    - Version 1.4 Release date: 13/07/2024 Leonardo Araujo and Aline Benevides
    - Version 1.3 Release date: 12/08/2015 Pedro J. de Rezende and J. Joao Dias Almeida
    - Version 1.2 Release date: 07/21/1996 Pedro J. de Rezende and J. Joao Dias Almeida
    - Version 1.1 Release date: 04/12/1994 Pedro J. de Rezende
    - Version 1.0 Release date: 02/13/1987 Pedro J. de Rezende
*/
export default {
  lang: "pt",
  words: "hard-ware soft-ware",
  patterns: {
    "1/1": "-",
    "002/2": ".s.t",
    "01/2": "aâaãaéaíaóaôaúeáeâeãeéeêeíeóeôeúiuiáiãiéiíióiúoáoãoéoêoíoóuáuâuãuéuêuíéoíaíeíoúo",
    "02/2": "tc",
    "03/2": "aaaeaocceaeeeoiaieiiioiâiêiôoaoeoorrssuaueuouu",
    "1/2": "babebibobubábâbãbébêbíbóbôbõbúcacecicocucácâcãcécêcícócôcõcúdadedidodudádâdãdédêdídódôdõdúfafefifofufáfâfãféfêfífófôfõfúgagegigogugágâgãgégêgígógôgõgújajejijojujájâjãjéjêjíjójõjúkakekikokukákâkãkékêkíkókõkúlalelilolulálâlãlélêlílólôlõlúmamemimomumámâmãmémêmímómômõmúnaneninonunánânãnénênínónônõnúpapepipopupápâpãpépêpípópôpõpúqurarerirorurárârãrérêrírórôrõrúsasesisosusásâsãsésêsísósôsõsútatetitotutátâtãtétêtítótôtõtúvavevivovuvávâvãvévêvívóvôvõvúxaxexixoxuxáxâxãxéxêxíxóxôxõxúzazezizozuzázâzãzézêzízózôzõzúçaçeçiçoçuçáçâçãçéçêçíçóçôçõçú",
    "12/2": "blbrchclcrdldrflfrglgrklkrlhnhplprtltrvlvrwlwr",
    "4/2": "a.e.o.",
    "001/3": "auibuiduifuijuinuisuitui",
    "002/3": ".mn.pt.tm",
    "01/3": "oimoinuin",
    "011/3": "uiç",
    "02/3": "cza",
    "102/3": "guáguãguéguêguíquáquâquãquéquêquí",
    "104/3": "guagueguiguoquaquequiquo",
    "0004/4": ".neo",
    "001/4": "doim",
    "002/4": ".gno.gnó.gnô.psi.psítuidtuit",
    "0023/4": "sublsubr",
    "01/4": "aindair.aiz.eimpeinceinfeingeinseinteinvuir.uiz.",
    "011/4": "ainh",
    "021/4": "oina",
    "12/4": "pneu",
    "00011/5": "proib",
    "002/5": "coima",
    "12001/5": "pseud",
    "00034/6": ".subli",
  },
};
