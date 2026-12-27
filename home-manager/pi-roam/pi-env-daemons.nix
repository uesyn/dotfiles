{ stdenvNoCC, fetchurl }:
stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "pi-env-daemons";
  version = "1.12.0";
  src = fetchurl {
    url = "https://registry.npmjs.org/@earendil-works/pi-env/-/pi-env-${finalAttrs.version}.tgz";
    hash = "sha512-g1i+gRxSFqPMsupkKV0UPrKIAI86Ot1TB5340Kc6RBfwCtZmFOcfybwbnsd+i8c3paByTs/ySMSdc3LxO7IT6w==";
  };
  dontConfigure = true;
  dontBuild = true;
  # Keep all remote targets byte-for-byte, without host ELF or Darwin fixups.
  dontFixup = true;
  installPhase = ''
    mv bin "$out"
    chmod +x "$out"/*/pi-env*
  '';
})
