'use strict';

function biHata(status, kod, mesaj) {
  const err = new Error(mesaj);
  err.status = status;
  err.kod = kod;
  return err;
}

module.exports = { biHata };
