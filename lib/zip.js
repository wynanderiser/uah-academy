// A small zip writer for "Download all my work".
//
// Files are stored without compression (photos are already compressed), and each one is
// written to the response as soon as it has been fetched, so only one picture is held in
// memory at a time however large someone's portfolio grows.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function dosTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

// out: anything with write(buffer) and end(), such as an HTTP response.
function createZipStream(out) {
  const entries = [];
  let offset = 0;
  const write = (buf) => { out.write(buf); offset += buf.length; };

  return {
    add(name, data, date = new Date()) {
      const nameBuf = Buffer.from(name, 'utf8');
      const crc = crc32(data);
      const { time, day } = dosTime(date);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);        // version needed
      local.writeUInt16LE(0x0800, 6);    // names are UTF-8
      local.writeUInt16LE(0, 8);         // stored, no compression
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(day, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(nameBuf.length, 26);
      local.writeUInt16LE(0, 28);
      entries.push({ nameBuf, crc, size: data.length, time, day, offset });
      write(local); write(nameBuf); write(data);
    },
    finish() {
      const start = offset;
      entries.forEach(e => {
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0);
        c.writeUInt16LE(20, 4);
        c.writeUInt16LE(20, 6);
        c.writeUInt16LE(0x0800, 8);
        c.writeUInt16LE(0, 10);
        c.writeUInt16LE(e.time, 12);
        c.writeUInt16LE(e.day, 14);
        c.writeUInt32LE(e.crc, 16);
        c.writeUInt32LE(e.size, 20);
        c.writeUInt32LE(e.size, 24);
        c.writeUInt16LE(e.nameBuf.length, 28);
        c.writeUInt32LE(e.offset, 42);
        write(c); write(e.nameBuf);
      });
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(entries.length, 8);
      end.writeUInt16LE(entries.length, 10);
      end.writeUInt32LE(offset - start, 12);
      end.writeUInt32LE(start, 16);
      out.write(end);
      out.end();
    }
  };
}

module.exports = { createZipStream, crc32 };
