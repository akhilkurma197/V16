// The memories behind devices: the disk, the video memory of the graphics controller, the scene and the serial line.
//
// They are kept in pages that copies of a machine share until one of them writes, so copying a
// machine (once a second, to go back in time) or comparing two of them costs almost nothing.
#pragma once
#include <algorithm>
#include <array>
#include <memory>
#include <vector>
#include "isa.hpp"

namespace v16 {

class Store {
public:
    static constexpr int PAGE = 1024;
    explicit Store(int words) : pages_((words + PAGE - 1) / PAGE, std::make_shared<Page>()) {}
    u16 operator[](u32 at) const { return (*pages_[at / PAGE])[at % PAGE]; }
    int size() const { return int(pages_.size()) * PAGE; }
    void set(u32 at, u16 value) {
        std::shared_ptr<Page>& page = pages_[at / PAGE];
        if (page.use_count() != 1) page = std::make_shared<Page>(*page);
        (*page)[at % PAGE] = value;
    }
    void clear() { std::fill(pages_.begin(), pages_.end(), std::make_shared<Page>()); }
    bool operator==(const Store& other) const {
        for (size_t i = 0; i < pages_.size(); i++)
            if (pages_[i] != other.pages_[i] && *pages_[i] != *other.pages_[i]) return false;
        return true;
    }

private:
    using Page = std::array<u16, PAGE>;
    std::vector<std::shared_ptr<Page>> pages_;
};

}  // namespace v16
