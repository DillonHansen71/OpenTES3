// Copyright (C) 2025-2026 Virtastic - https://virtastic.app
// SPDX-License-Identifier: GPL-3.0-or-later | part of opentes3
#ifndef OPENMW_MWRENDER_RIPPLESTEP_H
#define OPENMW_MWRENDER_RIPPLESTEP_H

// The water ripple map's clock, with no OSG and no GL, so the host can test it
// (server/test/ripplestep.test.ts compiles this header).
//   OT3-1174 (WR1): the map's size per tier (512 texels at 5 units a texel stepped at 30 Hz on
//   low: the same 2,560-unit area and wave speed, an eighth of the work; 1024 at 2.5 and 60 Hz
//   else), and its sleep: after kSleepAfter seconds without a stamp the field has decayed below
//   1% (0.98 a step, 0.98^240), so both passes stop until the next stamp, which clears the map.

#include <cmath>
#include <cstddef>

namespace MWRender::RippleStep
{
    /// The ripple map: texels a side, world units a texel, simulation steps a second.
    struct Layout
    {
        std::size_t mSize;
        float mWorldScale;
        double mFrequency;
    };

    /// The covered area (2,560 units) and the wave speed (0.53 texels a step) are the same for
    /// every size: a half-size map has texels twice as wide, stepped half as often.
    inline Layout layoutFor(int requestedSize)
    {
        if (requestedSize > 0 && requestedSize <= 512)
            return Layout{ 512, 5.f, 30.0 };
        return Layout{ 1024, 2.5f, 60.0 };
    }

    /// Seconds without a stamp after which the map sleeps.
    constexpr double kSleepAfter = 4.0;

    /// True when the map has had no stamp for longer than kSleepAfter (lastStamp < 0: never one).
    inline bool asleep(double now, double lastStamp)
    {
        return lastStamp < 0.0 || now - lastStamp > kSleepAfter;
    }
}

#endif
