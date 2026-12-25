//! The recording the app hands over: 16 kHz mono 16-bit PCM WAV.

/// 5 minutes of 16 kHz mono 16-bit audio is 9,600,000 bytes plus a header.
pub const MAX_WAV_BYTES: usize = 10 * 1024 * 1024;
const HEADER_BYTES: usize = 44;

/// RIFF/WAVE, PCM, 1 channel, 16 kHz, 16 bits, as samples from -1 to 1.
pub fn samples(wav: &[u8]) -> Result<Vec<f32>, String> {
    let le16 = |at: usize| u16::from_le_bytes([wav[at], wav[at + 1]]);
    let le32 = |at: usize| u32::from_le_bytes([wav[at], wav[at + 1], wav[at + 2], wav[at + 3]]);
    let valid = wav.len() > HEADER_BYTES
        && wav.len() <= MAX_WAV_BYTES
        && &wav[0..4] == b"RIFF"
        && &wav[8..12] == b"WAVE"
        && &wav[12..16] == b"fmt "
        && le16(20) == 1
        && le16(22) == 1
        && le32(24) == 16_000
        && le16(34) == 16
        && &wav[36..40] == b"data";
    if !valid {
        return Err("Recording is not 16 kHz mono 16-bit WAV.".into());
    }
    Ok(from_pcm16(&wav[HEADER_BYTES..]))
}

/// Little-endian 16-bit samples as samples from -1 to 1.
pub fn from_pcm16(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(2)
        .map(|pair| f32::from(i16::from_le_bytes([pair[0], pair[1]])) / 32_768.0)
        .collect()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn wav(samples: &[i16]) -> Vec<u8> {
        let data = (samples.len() * 2) as u32;
        let mut out = Vec::new();
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&(36 + data).to_le_bytes());
        out.extend_from_slice(b"WAVEfmt ");
        out.extend_from_slice(&16u32.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&16_000u32.to_le_bytes());
        out.extend_from_slice(&32_000u32.to_le_bytes());
        out.extend_from_slice(&2u16.to_le_bytes());
        out.extend_from_slice(&16u16.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&data.to_le_bytes());
        for sample in samples {
            out.extend_from_slice(&sample.to_le_bytes());
        }
        out
    }

    #[test]
    fn reads_samples_between_minus_one_and_one() {
        assert_eq!(
            samples(&wav(&[0, 16_384, -32_768])).unwrap(),
            [0.0, 0.5, -1.0]
        );
    }

    #[test]
    fn accepts_only_16k_mono_16_bit_pcm() {
        let good = wav(&[0; 16]);
        assert!(samples(&good).is_ok());
        let mut stereo = good.clone();
        stereo[22] = 2;
        assert!(samples(&stereo).is_err());
        let mut rate = good.clone();
        rate[24..28].copy_from_slice(&44_100u32.to_le_bytes());
        assert!(samples(&rate).is_err());
        let mut float = good;
        float[20] = 3;
        assert!(samples(&float).is_err());
        assert!(samples(b"RIFF").is_err());
        assert!(samples(&wav(&[])).is_err());
        assert!(samples(&wav(&vec![0; MAX_WAV_BYTES / 2])).is_err());
    }
}
