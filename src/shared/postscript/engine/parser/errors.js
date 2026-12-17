// Getypeerde fouten. Een onverwachte operator geeft een fout in plaats van een
// verkeerd plaatje, zodat een wijziging in de uitvoer van P opvalt.

export class PostscriptError extends Error {
  constructor(message, offset) {
    super(offset === undefined ? message : `${message} (byte ${offset})`);
    this.name = 'PostscriptError';
    this.offset = offset;
  }
}

export class UnsupportedOperatorError extends PostscriptError {
  constructor(operator, offset) {
    super(`unsupported operator '${operator}'`, offset);
    this.name = 'UnsupportedOperatorError';
    this.operator = operator;
  }
}

export class UndefinedNameError extends PostscriptError {
  constructor(name, offset) {
    super(`unknown name '${name}'`, offset);
    this.name = 'UndefinedNameError';
    this.nameText = name;
  }
}

export class StackError extends PostscriptError {
  constructor(message, offset) {
    super(message, offset);
    this.name = 'PostscriptStackError';
  }
}
