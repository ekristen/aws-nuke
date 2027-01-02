package resources

import (
	"context"

	"github.com/sirupsen/logrus"

	"github.com/aws/aws-sdk-go/aws"                  //nolint:staticcheck
	"github.com/aws/aws-sdk-go/service/ssm"          //nolint:staticcheck
	"github.com/aws/aws-sdk-go/service/ssm/ssmiface" //nolint:staticcheck

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const SSMMaintenanceWindowResource = "SSMMaintenanceWindow"

func init() {
	registry.Register(&registry.Registration{
		Name:     SSMMaintenanceWindowResource,
		Scope:    nuke.Account,
		Resource: &SSMMaintenanceWindow{},
		Lister:   &SSMMaintenanceWindowLister{},
	})
}

type SSMMaintenanceWindowLister struct{}

func (l *SSMMaintenanceWindowLister) List(_ context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	return listSSMMaintenanceWindows(ssm.New(opts.Session))
}

func listSSMMaintenanceWindows(svc ssmiface.SSMAPI) ([]resource.Resource, error) {
	resources := make([]resource.Resource, 0)

	params := &ssm.DescribeMaintenanceWindowsInput{
		MaxResults: aws.Int64(50),
	}

	for {
		output, err := svc.DescribeMaintenanceWindows(params)
		if err != nil {
			return nil, err
		}

		for _, windowIdentity := range output.WindowIdentities {
			var tags []*ssm.Tag
			tagResp, tagErr := svc.ListTagsForResource(&ssm.ListTagsForResourceInput{
				ResourceId:   windowIdentity.WindowId,
				ResourceType: aws.String(ssm.ResourceTypeForTaggingMaintenanceWindow),
			})
			if tagErr != nil {
				logrus.WithError(tagErr).Error("unable to list tags for maintenance window")
			} else if tagResp != nil {
				tags = tagResp.TagList
			}

			resources = append(resources, &SSMMaintenanceWindow{
				svc:  svc,
				ID:   windowIdentity.WindowId,
				Name: windowIdentity.Name,
				tags: tags,
			})
		}

		if output.NextToken == nil {
			break
		}

		params.NextToken = output.NextToken
	}

	return resources, nil
}

type SSMMaintenanceWindow struct {
	svc  ssmiface.SSMAPI
	ID   *string
	Name *string
	tags []*ssm.Tag
}

func (f *SSMMaintenanceWindow) Properties() types.Properties {
	properties := types.NewProperties()
	for _, tag := range f.tags {
		properties.SetTag(tag.Key, tag.Value)
	}
	properties.
		Set("ID", f.ID).
		Set("Name", f.Name)
	return properties
}

func (f *SSMMaintenanceWindow) Remove(_ context.Context) error {
	_, err := f.svc.DeleteMaintenanceWindow(&ssm.DeleteMaintenanceWindowInput{
		WindowId: f.ID,
	})

	return err
}

func (f *SSMMaintenanceWindow) String() string {
	return *f.ID
}
