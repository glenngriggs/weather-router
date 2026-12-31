"""Tables from open tank test research. Each one names its source.

Nothing here is fitted to our own boats.
"""

import numpy as np

# Drag of one slender hull beyond friction, in percent of the weight it carries. Rows are
# Froude numbers, columns are the length over the cube root of the volume the hull carries.
# J-F Masset, "Data to estimate the residuary drag of a catamaran", from the Southampton,
# Series 64, SSPA and NPL model tests. He averaged and smoothed them. The first four columns
# are as printed. The last two are printed for other Froude numbers, so they are interpolated,
# and the last is meant for 11.5 to 12.5. Speeds that a column does not reach follow its last
# slope. He shares the paper under the GNU General Public License and links to the text of the
# AGPL. Only measured numbers are taken from it here.
# https://www.boatdesign.net/attachments/data-to-estimate-the-residuary-drag-of-a-catamaran-pdf.150008/
SLENDER_FROUDE = np.array(
    [
        0.15,
        0.2,
        0.25,
        0.3,
        0.35,
        0.4,
        0.45,
        0.5,
        0.55,
        0.6,
        0.65,
        0.7,
        0.75,
        0.8,
        0.85,
        0.9,
        0.95,
        1.0,
        1.05,
    ]
)
SLENDER_LENGTH_RATIO = np.array([6.5, 7.5, 8.5, 9.5, 10.5, 12.0])
SLENDER_DRAG_PERCENT = np.array(
    [
        [0.16, 0.11, 0.11, 0.11, 0.14, 0.14],
        [0.25, 0.24, 0.24, 0.24, 0.26, 0.26],
        [0.45, 0.44, 0.44, 0.44, 0.4, 0.41],
        [0.73, 0.73, 0.73, 0.73, 0.63, 0.58],
        [1.21, 1.21, 1.17, 1.04, 0.9, 0.76],
        [1.94, 1.84, 1.69, 1.46, 1.18, 1.01],
        [3.12, 2.71, 2.2, 1.86, 1.45, 1.19],
        [4.16, 3.34, 2.64, 2.15, 1.7, 1.38],
        [4.77, 3.71, 2.95, 2.42, 1.92, 1.57],
        [5.12, 3.95, 3.18, 2.66, 2.13, 1.74],
        [5.39, 4.16, 3.4, 2.88, 2.34, 1.91],
        [5.57, 4.35, 3.57, 3.08, 2.53, 2.14],
        [5.81, 4.68, 3.82, 3.3, 2.71, 2.38],
        [6.11, 4.91, 4.05, 3.52, 2.91, 2.6],
        [6.33, 5.15, 4.27, 3.79, 3.19, 2.85],
        [6.55, 5.4, 4.52, 4.08, 3.46, 3.1],
        [6.76, 5.75, 4.87, 4.37, 3.73, 3.35],
        [7.06, 6.07, 5.21, 4.66, 4.0, 3.59],
        [7.39, 6.49, 5.56, 4.95, 4.28, 3.83],
    ]
)

# Drag of a bare monohull beyond friction, over the weight of the water it moves.
# Keuning and Katgert 2008, as printed in Kleijweg, TU Delft 2016, table B.2.
# https://repository.tudelft.nl/file/File_b89cddac-c130-429c-9b24-b71e453a1061
MONOHULL_FROUDE = np.array([0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75])
MONOHULL_DRAG = np.array(
    [
        [-0.0005, 0.0023, -0.0086, -0.0015, 0.0061, 0.001, 0.0001, 0.0052],
        [-0.0003, 0.0059, -0.0064, 0.007, 0.0014, 0.0013, 0.0005, -0.002],
        [-0.0002, -0.0156, 0.0031, -0.0021, -0.007, 0.0148, 0.001, -0.0043],
        [-0.0009, 0.0016, 0.0337, -0.0285, -0.0367, 0.0218, 0.0015, -0.0172],
        [-0.0026, -0.0567, 0.0446, -0.1091, -0.0707, 0.0914, 0.0021, -0.0078],
        [-0.0064, -0.4034, -0.125, 0.0273, -0.1341, 0.3578, 0.0045, 0.1115],
        [-0.0218, -0.5261, -0.2945, 0.2485, -0.2428, 0.6293, 0.0081, 0.2086],
        [-0.0388, -0.5986, -0.3038, 0.6033, -0.043, 0.8332, 0.0106, 0.1336],
        [-0.0347, -0.4764, -0.2361, 0.8726, 0.4219, 0.899, 0.0096, -0.2272],
        [-0.0361, 0.0037, -0.296, 0.9661, 0.6123, 0.7534, 0.01, -0.3352],
        [0.0008, 0.3728, -0.3667, 1.3957, 1.0343, 0.323, 0.0072, -0.4632],
        [0.0108, -0.1238, -0.2026, 1.1282, 1.1836, 0.4973, 0.0038, -0.4477],
        [0.1023, 0.7726, 0.504, 1.7867, 2.1934, -1.5479, -0.0115, -0.0977],
    ]
)

# Change of that drag at 20 degrees of heel, in thousandths. Columns are Froude numbers.
# Keuning and Sonnenberg 1998, as printed in Borba Labi, Liege 2019.
# https://matheo.uliege.be/handle/2268.2/8502
HEEL_FROUDE = np.array([0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55])
HEEL_DRAG = np.array(
    [
        [-0.0268, 0.6628, 1.6433, -0.8659, -3.2715, -0.1976, 1.5873],
        [-0.0014, -0.0632, -0.2144, -0.0354, 0.1372, -0.148, -0.3749],
        [-0.0057, -0.0699, -0.164, 0.2226, 0.5547, -0.6593, -0.7105],
        [0.0016, 0.0069, 0.0199, 0.0188, 0.0268, 0.1862, 0.2146],
        [-0.007, 0.0459, -0.054, -0.58, -1.0064, -0.7489, -0.4818],
        [-0.0017, -0.0004, -0.0268, -0.1133, -0.2026, -0.1648, -0.1174],
    ]
)

# Change of the wetted area with heel, in percent. Same thesis. Columns are heel angles.
WETTED_HEEL_DEG = np.array([0.0, 5.0, 10.0, 15.0, 20.0, 25.0, 30.0, 35.0])
WETTED_CHANGE = np.array(
    [
        [0.0, -4.112, -4.522, -3.291, 1.85, 6.51, 12.334, 14.648],
        [0.0, 0.054, -0.132, -0.389, -1.2, -2.305, -3.911, -5.182],
        [0.0, -0.027, -0.077, -0.118, -0.109, -0.066, 0.024, 0.102],
        [0.0, 6.329, 8.738, 8.949, 5.364, 3.443, 1.767, 3.497],
    ]
)
