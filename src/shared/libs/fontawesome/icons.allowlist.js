/**
 * Iconen die scripts/build-fontawesome-subset.js niet zelf in de broncode kan vinden, maar die wel
 * getoond moeten kunnen worden. Denk aan iconnamen die uit de server komen of die in code worden
 * samengesteld uit losse stukken.
 *
 * Iconen die gewoon als fa-<naam> in de code staan, of als string-literal ("tractor") in een
 * datastructuur, worden automatisch meegenomen en hoeven hier niet bij.
 *
 * Een naam die hier staat maar niet in de Font Awesome bundel voorkomt laat de build falen, dus
 * dit is meteen een controle op typefouten.
 */
module.exports = [
];
