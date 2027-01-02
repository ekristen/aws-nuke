package resources

import (
	"errors"
	"testing"

	"github.com/aws/aws-sdk-go/aws"                  //nolint:staticcheck
	"github.com/aws/aws-sdk-go/service/ssm"          //nolint:staticcheck
	"github.com/aws/aws-sdk-go/service/ssm/ssmiface" //nolint:staticcheck

	"github.com/stretchr/testify/assert"
)

type fakeSSMMaintenanceWindowAPI struct {
	ssmiface.SSMAPI
	tagInputs []*ssm.ListTagsForResourceInput
	tagErr    error
}

func (f *fakeSSMMaintenanceWindowAPI) DescribeMaintenanceWindows(
	_ *ssm.DescribeMaintenanceWindowsInput,
) (*ssm.DescribeMaintenanceWindowsOutput, error) {
	return &ssm.DescribeMaintenanceWindowsOutput{
		WindowIdentities: []*ssm.MaintenanceWindowIdentity{
			{WindowId: aws.String("mw-0123456789abcdef0"), Name: aws.String("nightly")},
		},
	}, nil
}

func (f *fakeSSMMaintenanceWindowAPI) ListTagsForResource(
	in *ssm.ListTagsForResourceInput,
) (*ssm.ListTagsForResourceOutput, error) {
	f.tagInputs = append(f.tagInputs, in)
	if f.tagErr != nil {
		return nil, f.tagErr
	}
	return &ssm.ListTagsForResourceOutput{
		TagList: []*ssm.Tag{{Key: aws.String("aws-nuke"), Value: aws.String("ignore")}},
	}, nil
}

func Test_SSMMaintenanceWindow_List_LoadsTags(t *testing.T) {
	a := assert.New(t)

	fake := &fakeSSMMaintenanceWindowAPI{}
	resources, err := listSSMMaintenanceWindows(fake)
	a.NoError(err)
	a.Len(resources, 1)

	window := resources[0].(*SSMMaintenanceWindow)
	props := window.Properties()
	a.Equal("mw-0123456789abcdef0", props.Get("ID"))
	a.Equal("nightly", props.Get("Name"))
	a.Equal("ignore", props.Get("tag:aws-nuke"))

	a.Len(fake.tagInputs, 1)
	a.Equal("mw-0123456789abcdef0", aws.StringValue(fake.tagInputs[0].ResourceId))
	a.Equal(ssm.ResourceTypeForTaggingMaintenanceWindow, aws.StringValue(fake.tagInputs[0].ResourceType))
}

func Test_SSMMaintenanceWindow_List_TagListingFails(t *testing.T) {
	a := assert.New(t)

	fake := &fakeSSMMaintenanceWindowAPI{tagErr: errors.New("AccessDeniedException")}
	resources, err := listSSMMaintenanceWindows(fake)
	a.NoError(err)
	a.Len(resources, 1)

	window := resources[0].(*SSMMaintenanceWindow)
	a.Nil(window.tags)

	props := window.Properties()
	a.Equal("mw-0123456789abcdef0", props.Get("ID"))
	a.Equal("nightly", props.Get("Name"))
	a.Equal("", props.Get("tag:aws-nuke"))
}
