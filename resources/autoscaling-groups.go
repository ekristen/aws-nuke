package resources

import (
	"context"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/autoscaling"
	autoscalingtypes "github.com/aws/aws-sdk-go-v2/service/autoscaling/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	libsettings "github.com/ekristen/libnuke/pkg/settings"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AutoScalingGroupResource = "AutoScalingGroup"

func init() {
	registry.Register(&registry.Registration{
		Name:     AutoScalingGroupResource,
		Scope:    nuke.Account,
		Resource: &AutoScalingGroup{},
		Lister:   &AutoScalingGroupLister{},
		Settings: []string{
			"DisableDeletionProtection",
		},
	})
}

type AutoScalingGroupClient interface {
	autoscaling.DescribeAutoScalingGroupsAPIClient
	UpdateAutoScalingGroup(ctx context.Context, params *autoscaling.UpdateAutoScalingGroupInput,
		optFns ...func(*autoscaling.Options)) (*autoscaling.UpdateAutoScalingGroupOutput, error)
	DeleteAutoScalingGroup(ctx context.Context, params *autoscaling.DeleteAutoScalingGroupInput,
		optFns ...func(*autoscaling.Options)) (*autoscaling.DeleteAutoScalingGroupOutput, error)
}

type AutoScalingGroupLister struct {
	svc AutoScalingGroupClient
}

func (l *AutoScalingGroupLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	svc := l.svc
	if svc == nil {
		svc = autoscaling.NewFromConfig(*opts.Config)
	}

	resources := make([]resource.Resource, 0)

	params := &autoscaling.DescribeAutoScalingGroupsInput{}
	paginator := autoscaling.NewDescribeAutoScalingGroupsPaginator(svc, params)
	for paginator.HasMorePages() {
		page, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range page.AutoScalingGroups {
			group := &page.AutoScalingGroups[i]
			resources = append(resources, &AutoScalingGroup{
				svc:                svc,
				Name:               group.AutoScalingGroupName,
				CreatedTime:        group.CreatedTime,
				DeletionProtection: group.DeletionProtection,
				Tags:               group.Tags,
			})
		}
	}

	return resources, nil
}

type AutoScalingGroup struct {
	svc                AutoScalingGroupClient
	settings           *libsettings.Setting
	Name               *string                             `description:"The name of the Auto Scaling group."`
	CreatedTime        *time.Time                          `description:"The time the Auto Scaling group was created."`
	DeletionProtection autoscalingtypes.DeletionProtection `description:"The deletion protection mode of the Auto Scaling group."`
	Tags               []autoscalingtypes.TagDescription
}

func (asg *AutoScalingGroup) Settings(setting *libsettings.Setting) {
	asg.settings = setting
}

func (asg *AutoScalingGroup) Remove(ctx context.Context) error {
	if asg.DeletionProtection != "" && asg.DeletionProtection != autoscalingtypes.DeletionProtectionNone &&
		asg.settings != nil && asg.settings.GetBool("DisableDeletionProtection") {
		_, err := asg.svc.UpdateAutoScalingGroup(ctx, &autoscaling.UpdateAutoScalingGroupInput{
			AutoScalingGroupName: asg.Name,
			DeletionProtection:   autoscalingtypes.DeletionProtectionNone,
		})
		if err != nil {
			return err
		}
	}

	_, err := asg.svc.DeleteAutoScalingGroup(ctx, &autoscaling.DeleteAutoScalingGroupInput{
		AutoScalingGroupName: asg.Name,
		ForceDelete:          aws.Bool(true),
	})
	return err
}

func (asg *AutoScalingGroup) String() string {
	return *asg.Name
}

func (asg *AutoScalingGroup) Properties() types.Properties {
	properties := types.NewProperties()
	for _, tag := range asg.Tags {
		properties.SetTag(tag.Key, tag.Value)
	}

	properties.Set("CreatedTime", asg.CreatedTime)
	properties.Set("Name", asg.Name)
	properties.Set("DeletionProtection", asg.DeletionProtection)

	return properties
}
